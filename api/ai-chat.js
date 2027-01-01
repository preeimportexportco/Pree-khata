// POST /api/ai-chat — understands one WhatsApp-simulator message (voice or text, Hindi / Hinglish / English)
// with Gemini Function Calling and returns the actions to run. The browser then shows a card for each
// action and saves it with the user's own login (Row Level Security), so nothing here writes data.
//
// body: { action?: 'status' | 'speak', message, client_id, history?: [{ from: 'me'|'bot', text }], pending?: 'sale'|'payment'|'paycard'|'action' }
// v8: action 'speak' charges ONE spoken reply (speaking fee + GST) from the shop's AI wallet — the voice itself
//     is made by the browser (free hi-IN speech), so no extra paid API key is needed.
// Scoping: Super Admin must send client_id (the shop being viewed). Shop owners / staff are ALWAYS
// limited to their own shop — any client_id they send is ignored.
import { handler, getCaller, serviceClient, HttpError, planPaused, planPausedError } from './_lib/common.js';
import { geminiGenerate, geminiModels, logUsage, chargeTokens, WALLET_LOW_AT } from './_lib/gemini.js';
import { walletLow } from './_lib/push.js';
import { loadSetup, jobReady, jobLabel, runJob, openAiChat, geminiModelsFor, costOfProvider, logUsageCost, callsInText } from './_lib/ai-providers.js';

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const N = (description) => ({ type: 'NUMBER', description });

export const TOOLS = [
  { name: 'create_sale', description: 'Make a sale bill / invoice: goods sold to a party (customer). Deducts stock and updates udhaar.',
    parameters: { type: 'OBJECT', properties: {
      party_name: S('Buyer / customer name — ALWAYS fill it when the message names one ("Ramesh ko 2 bori…" → "Ramesh"; "Gupta ji ko" → "Gupta ji"). Use the exact KNOWN PARTIES name when it clearly refers to one. Leave empty only when no buyer is named (a cash counter sale).'),
      items: { type: 'ARRAY', description: 'Goods sold', items: { type: 'OBJECT', properties: {
        item_name: S('Product. Use the exact SHOP ITEMS name when it clearly refers to one, else the spoken name.'),
        qty: N('Quantity sold'), unit: S('Unit spoken (bori, carton, kg, piece...)'),
        rate: N('Price PER UNIT if spoken ("380 ka", "@50", "rate 65", "per piece", "8 rupaye ke hisaab se" = 8 each, "aath rupaye ka ek" = 8). Hindi number words count (paanch=5, aath=8). Always fill it when a price is said — the spoken price wins over the stock rate'),
        line_total: N('Whole amount for this line if spoken as a total ("total 2500", "kul", "mein")') }, required: ['item_name'] } },
      payment_mode: S('cash = paid fully in cash/nakad; online = paid fully by UPI/GPay/PhonePe/Paytm/bank; udhaar = credit/baaki/udhaar; partial = some money paid now; unspecified = not said', { enum: ['cash', 'online', 'udhaar', 'partial', 'unspecified'] }),
      amount_paid: N('Money received now, only for partial payment'),
      paid_full: { type: 'BOOLEAN', description: 'true when the WHOLE bill was paid now ("poora payment", "pure paise de diye", "full payment", "cash de diya")' },
      udhaar_amount: N('Only this much stays as udhaar / baaki on this bill ("300 udhaar", "300 rupaye baaki hai") — the rest was paid'),
      phone: S('10-digit mobile number if the user said one for this party / to send the bill ("number 9876543210 par bhejo"). Never a quantity or price.') }, required: ['items'] } },
  { name: 'confirm', description: 'The user answers the PENDING confirmation (see PENDING). yes=true for haan / save karo / kar do / bana do / ok / theek hai / pakka / done; yes=false for nahi / cancel / mat karo / rehne do / galat hai.',
    parameters: { type: 'OBJECT', properties: { yes: { type: 'BOOLEAN', description: 'true = save / confirm, false = cancel' } }, required: ['yes'] } },
  { name: 'set_payment', description: 'How much of a bill was paid, said AFTER the bill / about the pending bill or a party ("inhone payment poora kiya", "pure paise de diye", "300 udhaar likh do", "300 rupaye baaki hai").',
    parameters: { type: 'OBJECT', properties: { paid_full: { type: 'BOOLEAN', description: 'true = whole amount paid, udhaar 0' }, udhaar_amount: N('Amount that stays as udhaar / baaki'),
      party_name: S('Party, only if named'), invoice_no: S('Bill number, only if said') } } },
  { name: 'record_payment', description: 'Money RECEIVED from a party against their udhaar ("Ramesh ne 2000 jama kiye", "received 5000 from X").',
    parameters: { type: 'OBJECT', properties: { party_name: S('Party who paid'), amount: N('Amount received'), mode: S('Payment mode', { enum: ['cash', 'upi', 'bank', 'other'] }) }, required: ['party_name', 'amount'] } },
  { name: 'add_udhaar', description: 'Add old dues / manual udhaar to a party WITHOUT a bill ("Ramesh ke khate mein 5000 udhaar jodo", "opening balance").',
    parameters: { type: 'OBJECT', properties: { party_name: S('Party'), amount: N('Amount to add to udhaar'), note: S('Reason, optional') }, required: ['party_name', 'amount'] } },
  { name: 'check_udhaar', description: 'Show pending udhaar / balance of one party, or of all parties when no party is named ("kiska kitna baaki hai").',
    parameters: { type: 'OBJECT', properties: { party_name: S('Party name; leave empty for all parties') } } },
  { name: 'check_stock', description: 'Show live stock of one item, low-stock items, or the whole inventory.',
    parameters: { type: 'OBJECT', properties: { item_name: S('Item to check; empty for all items'), low_only: { type: 'BOOLEAN', description: 'true when asking for low / kam / khatam stock' }, warehouse_name: S('Godown to filter, optional') } } },
  { name: 'add_item', description: 'Add a NEW item / product to stock.',
    parameters: { type: 'OBJECT', properties: { item_name: S('New item name'), rate: N('Selling rate per unit'), purchase_rate: N('Purchase / kharid rate, optional'),
      opening_stock: N('Opening stock quantity'), unit: S('Unit (Bori, Bag, Kg, Piece, Carton, Box, Litre...)'), warehouse_name: S('Godown / warehouse'),
      gst_percent: N('GST % (0, 5, 12, 18, 28)'), hsn_code: S('HSN code, optional') }, required: ['item_name'] } },
  { name: 'update_item_rate', description: 'Change the selling and/or purchase rate of an EXISTING item ("cement ka rate 400 kar do").',
    parameters: { type: 'OBJECT', properties: { item_name: S('Existing item (exact SHOP ITEMS name when clear)'), sale_rate: N('New selling rate'), purchase_rate: N('New purchase rate') }, required: ['item_name'] } },
  { name: 'add_warehouse', description: 'Create a new warehouse / godown.',
    parameters: { type: 'OBJECT', properties: { name: S('Godown name'), address: S('Location / address, optional') }, required: ['name'] } },
  { name: 'list_warehouses', description: 'List all warehouses / godowns of the shop.' },
  { name: 'add_party', description: 'Add a new buying party / customer (optionally with an opening balance = old udhaar they already owe).',
    parameters: { type: 'OBJECT', properties: { name: S('Party name'), phone: S('Mobile number'), gstin: S('15-character GSTIN'), address: S('Address / city'),
      opening_balance: N('Opening balance / purana udhaar the party already owes, only if spoken') }, required: ['name'] } },
  { name: 'show_invoice', description: 'Look up ONE bill / invoice and show its full details (party, items, total, payment, E-Way Bill) — by invoice number, or the latest bill of a party. Also used to PRINT a bill.',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill / invoice number as spoken, e.g. GT-0012, GT0012, 12'), party_name: S('Party whose latest bill is wanted (when no number)'),
      print: { type: 'BOOLEAN', description: 'true if the user wants to print it (print / chhapo / printout)' } } } },
  { name: 'delete_invoice', description: 'DELETE a bill / invoice by its number ("GT-0012 delete karo", "bill 12 hatao", "invoice 5 cancel kar do"). The app always asks for confirmation.',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill / invoice number as spoken'), party_name: S('Party whose latest bill is meant, if no number') } } },
  { name: 'edit_invoice', description: 'MODIFY / edit / correct an existing bill ("GT-0012 edit karo", "bill 12 mein qty badlo").',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill / invoice number as spoken'), party_name: S('Party whose latest bill is meant, if no number') } } },
  { name: 'list_parties', description: 'List or search parties / customers.',
    parameters: { type: 'OBJECT', properties: { search: S('Name or phone to search; empty for all') } } },
  { name: 'add_staff', description: 'Create a staff member with their own login User ID and password.',
    parameters: { type: 'OBJECT', properties: { staff_name: S('Staff person name'), login_id: S('Desired User ID, only if spoken'), password: S('Desired password, only if spoken') }, required: ['staff_name'] } },
  { name: 'eway_bill', description: 'E-Way Bill: generate it for a bill, or open the government E-Way Bill portal.',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill / invoice number if spoken'), party_name: S('Party whose latest bill needs the E-Way Bill'), open_portal: { type: 'BOOLEAN', description: 'true if the user only wants to open the govt portal' } } } },
  { name: 'reply', description: 'Answer greetings, questions or ask ONE short clarifying question when nothing else fits. Reply in the user\'s language (Hinglish in Roman script by default).',
    parameters: { type: 'OBJECT', properties: { text: S('Short reply') }, required: ['text'] } },
];
/* v55: Purchase tab (AI side) — goods BOUGHT from a supplier. Only these two functions there. */
export const PURCHASE_TOOLS = [
  { name: 'create_purchase', description: 'Record a PURCHASE bill: goods bought FROM a supplier (stock goes up).',
    parameters: { type: 'OBJECT', properties: {
      supplier_name: S('Supplier / seller the goods were bought FROM ("Sharma Traders se liya" → "Sharma Traders"). Use the exact KNOWN SUPPLIERS name when it clearly refers to one.'),
      supplier_bill_no: S('Bill / invoice number printed on the supplier\'s bill, only if said'),
      items: { type: 'ARRAY', description: 'Goods bought', items: { type: 'OBJECT', properties: {
        item_name: S('Product. Use the exact SHOP ITEMS name when it clearly refers to one, else the spoken name.'),
        qty: N('Quantity bought'), unit: S('Unit spoken (carton, piece, kg...)'),
        rate: N('Purchase price PER UNIT in the bill currency, only if spoken'),
        line_total: N('Whole amount for this line if spoken as a total') }, required: ['item_name'] } },
      payment_mode: S('paid = whole bill paid to the supplier now; unpaid = nothing paid / baaki / udhaar; partial = some paid now; unspecified = not said', { enum: ['paid', 'unpaid', 'partial', 'unspecified'] }),
      pay_method: S('How the supplier was paid, only if said', { enum: ['cash', 'upi', 'bank', 'cheque', 'other'] }),
      amount_paid: N('Money paid to the supplier now, only for partial payment (in the bill currency)') }, required: ['items'] } },
  TOOLS.find((t) => t.name === 'reply'),
];
const NAMES = new Set([...TOOLS, ...PURCHASE_TOOLS].map((t) => t.name));
export function purchasePrompt(ctx) {
  const today = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
  return `You record PURCHASE bills (goods the Indian shop "${ctx.shop}" BOUGHT from a supplier) inside its billing app. Today is ${today}.
Messages are short, often voice-typed in Hindi (Devanagari), Hinglish or English, with typos.
ALWAYS answer by calling a function. Use create_purchase for any purchase; reply only to ask ONE short question when nothing can be understood.
Rules:
- "X se liya / kharida / mangwaya / aaya / purchase kiya", "X ka maal aaya", "bought from X" → supplier_name X. Never treat the supplier as a customer.
- Numbers: ek=1, do=2, teen=3, char=4, paanch=5, das=10, bees=20, pachas=50, sau=100, hazaar=1000, lakh=100000. A number right BEFORE a product is its qty.
- One entry in items PER product, never merge or drop one. Item names: brand + product only. Map to the exact SHOP ITEMS name when it clearly is one; else keep the spoken name.
- Never invent rates, qty or fx_rate that were not said.
- payment: "poora de diya / paid / payment kar diya" → paid; "baaki / udhaar / abhi nahi diya" → unpaid; "500 de diye" → partial with amount_paid 500; not said → unspecified.
SHOP ITEMS (name | unit | sale rate | godown | stock): ${JSON.stringify(ctx.items)}
KNOWN SUPPLIERS: ${JSON.stringify(ctx.parties)}`;
}

export function systemPrompt(ctx) {
  const today = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
  return `You are the billing assistant inside the WhatsApp-style chat of the Indian shop "${ctx.shop}". Today is ${today}.
The user is ${ctx.role === 'staff' ? 'a staff member' : 'the shop owner (or Pree Khata support acting for the owner)'}. Messages are short, often voice-typed in Hindi (Devanagari), Hinglish or English, with typos and missing words.
ALWAYS answer by calling one or more functions. Never write plain text outside the reply function.
Rules:
- Work ONLY with this shop's data listed below. Map spoken names to the exact listed name when it clearly refers to it (spelling / pronunciation / transliteration mistakes are common: "simant"→"Cement", "rames"→"Ramesh Kumar"). If nothing matches, keep the spoken name — the app will offer "add new".
- Numbers: ek=1, do=2, teen=3, char=4, paanch=5, das=10, bees=20, pachas=50, sau=100, dedh sau=150, dhai sau=250, hazaar=1000, "das hazaar"=10000, lakh=100000, 1.5k=1500.
- Ignore filler words (aaj, kal, maine, humne, ko, ka, ke, ki, diya, diye, bheja, becha, bill banao, bhai, ji, rupaye, rs).
- "X ko ... diya / becha / bill" = create_sale for party X. "X ne ... diye / jama / mile" with only money = record_payment.
- payment_mode: udhaar/baaki/credit → udhaar; cash/nakad → cash; UPI/GPay/PhonePe/Paytm/online/bank → online; "X ne 2000 diye baaki udhaar" inside a sale → partial with amount_paid 2000; not said → unspecified.
- Never invent rates, phone numbers, GSTIN, passwords or quantities that were not said — leave them out. A number said right BEFORE a product is that product's qty, never the rate of the product before it ("5 Boat charger 6 Realme earphone" = qty 5 and qty 6, no rates).
- "party X ko ..." / "X ko 5 ... diye" → party_name is X ("humne party Sachin Accessories ko ..." → "Sachin Accessories").
- Item names: brand + product only, drop the joining words ke / ka / ki ("Boat ke charger" → "Boat Charger", "Realme ke wired earphone" → "Realme Wired Earphone"). Each spoken product appears ONCE.
- Several requests in one message → call several functions in order.
- A bill with several goods → ONE create_sale with one entry in items PER product, even when they are not joined by "aur" / "and" / comma ("10 bori cement 380 ka 5 box tiles 450 ka" = 2 items). Never drop or merge a product.
- A product that is NOT in SHOP ITEMS stays a separate item with its spoken name — never swap it for a different shop item just because the names look a little alike (the app asks the user to add it as a new item).
- A 10-digit mobile number in a bill sentence goes to create_sale.phone, never into qty / rate.
- Bill / invoice numbers look like GT-0012, GT0012 or just "bill 12" / "invoice number 12" — copy what was said (keep letters and digits). "bill 12 delete / hatao / cancel / mitao" = delete_invoice; "bill 12 dikhao / details / kholo / kya hai" = show_invoice; "print / chhapo" = show_invoice with print true; "edit / modify / badlo / sudharo / galat hai" an existing bill = edit_invoice. Never delete without a bill number or party.
- "nayi party X 9876543210 GST ... purana udhaar 5000" → add_party with opening_balance 5000. "naya item X 50 box 450 rate 18% GST Main godown" → add_item.
- Payment words: "payment poora kiya / pure rupees diye / poore paise de diye / full payment / cash de diya" = paid_full; "300 udhaar hai / 300 rupaye baaki / 300 udhar likh do / inhone 300 udhar kiya" = udhaar_amount 300. Inside a new sale use create_sale.paid_full / create_sale.udhaar_amount; about an earlier or pending bill use set_payment.
- ${ctx.pending ? `PENDING: a ${ctx.pending === 'sale' ? 'sale bill draft' : ctx.pending === 'paycard' ? '"kitne paise mile" payment question for the bill just saved' : ctx.pending === 'payment' ? 'payment entry' : ctx.pending === 'share' ? '"bill WhatsApp par bhejun?" question for the bill just saved (a mobile number answer → reply with that number only)' : 'card'} is waiting for the user's confirmation. A plain yes / no style answer → confirm. Payment words → set_payment.` : 'Nothing is waiting for confirmation.'}
- If the request is unclear, call reply with ONE short, friendly Hinglish question that also gives an example of what to say.
SHOP ITEMS (name | unit | rate | godown | stock): ${JSON.stringify(ctx.items)}
KNOWN PARTIES: ${JSON.stringify(ctx.parties)}
GODOWNS: ${JSON.stringify(ctx.warehouses)}
RECENT BILLS (invoice | party | total): ${JSON.stringify(ctx.bills)}
${ctx.history ? `RECENT CHAT (oldest first):\n${ctx.history}` : ''}`;
}

/** Keeps only known functions and well-formed values. */
export function sanitizeCall(name, a) {
  a = a && typeof a === 'object' ? a : {};
  const s = (v, n = 80) => (v === undefined || v === null || v === '' ? undefined : clip(v, n) || undefined);
  const n = (v) => { const x = Number(String(v ?? '').replace(/[,₹\s]/g, '')); return Number.isFinite(x) && x > 0 ? Math.round(x * 1000) / 1000 : undefined; };
  const b = (v) => v === true || v === 'true';
  const out = {};
  switch (name) {
    case 'create_sale':
      out.party_name = s(a.party_name, 60);
      out.items = (Array.isArray(a.items) ? a.items : []).slice(0, 25).filter((l) => l && l.item_name).map((l) => ({ item_name: s(l.item_name, 100), qty: n(l.qty) || 1, unit: s(l.unit, 20), rate: n(l.rate), line_total: n(l.line_total) }));
      out.payment_mode = ['cash', 'online', 'udhaar', 'partial', 'unspecified'].includes(a.payment_mode) ? a.payment_mode : 'unspecified';
      out.amount_paid = n(a.amount_paid);
      out.paid_full = b(a.paid_full) || undefined;
      out.udhaar_amount = a.udhaar_amount === 0 || a.udhaar_amount === '0' ? 0 : n(a.udhaar_amount);
      { const ph = String(a.phone ?? '').replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, ''); out.phone = /^[6-9]\d{9}$/.test(ph) ? ph : undefined; }
      break;
    case 'create_purchase':
      out.supplier_name = s(a.supplier_name, 80);
      out.supplier_bill_no = s(a.supplier_bill_no, 40);
      out.items = (Array.isArray(a.items) ? a.items : []).slice(0, 50).filter((l) => l && l.item_name).map((l) => ({ item_name: cleanItemName(s(l.item_name, 100), l.qty), qty: n(l.qty) || 1, unit: s(l.unit, 20), rate: n(l.rate), line_total: n(l.line_total) }));
      out.currency = 'INR';   // v57: ₹ only
      out.pay_method = ['cash', 'upi', 'bank', 'cheque', 'other'].includes(a.pay_method) ? a.pay_method : undefined;
      out.payment_mode = ['paid', 'unpaid', 'partial', 'unspecified'].includes(a.payment_mode) ? a.payment_mode : 'unspecified';
      out.amount_paid = n(a.amount_paid);
      break;
    case 'confirm': out.yes = !(a.yes === false || a.yes === 'false'); break;
    case 'set_payment':
      out.paid_full = b(a.paid_full) || undefined;
      out.udhaar_amount = a.udhaar_amount === 0 || a.udhaar_amount === '0' ? 0 : n(a.udhaar_amount);
      out.party_name = s(a.party_name, 60);
      out.invoice_no = s(String(a.invoice_no ?? '').toUpperCase().replace(/[^A-Z0-9\/-]/g, ''), 30);
      if (!out.paid_full && out.udhaar_amount === undefined) return null;
      break;
    case 'record_payment': out.party_name = s(a.party_name, 60); out.amount = n(a.amount); out.mode = ['cash', 'upi', 'bank', 'other'].includes(a.mode) ? a.mode : 'cash'; break;
    case 'add_udhaar': out.party_name = s(a.party_name, 60); out.amount = n(a.amount); out.note = s(a.note, 120); break;
    case 'check_udhaar': out.party_name = s(a.party_name, 60); break;
    case 'check_stock': out.item_name = s(a.item_name, 100); out.low_only = b(a.low_only); out.warehouse_name = s(a.warehouse_name, 60); break;
    case 'add_item': Object.assign(out, { item_name: s(a.item_name, 100), rate: n(a.rate), purchase_rate: n(a.purchase_rate), opening_stock: n(a.opening_stock), unit: s(a.unit, 20), warehouse_name: s(a.warehouse_name, 60), gst_percent: [0, 5, 12, 18, 28].includes(Number(a.gst_percent)) ? Number(a.gst_percent) : undefined, hsn_code: (String(a.hsn_code ?? '').replace(/\D/g, '').slice(0, 8)) || undefined }); break;   // v57: HSN is 4–8 digits
    case 'update_item_rate': Object.assign(out, { item_name: s(a.item_name, 100), sale_rate: n(a.sale_rate), purchase_rate: n(a.purchase_rate) }); break;
    case 'add_warehouse': out.name = s(a.name, 60); out.address = s(a.address, 160); break;
    case 'list_warehouses': break;
    case 'add_party': Object.assign(out, { name: s(a.name, 60), phone: s(String(a.phone ?? '').replace(/[^\d+]/g, ''), 15), gstin: s(String(a.gstin ?? '').replace(/\s/g, '').toUpperCase(), 15), address: s(a.address, 160), opening_balance: n(a.opening_balance) }); break;
    case 'show_invoice': case 'delete_invoice': case 'edit_invoice':
      Object.assign(out, { invoice_no: s(String(a.invoice_no ?? '').toUpperCase().replace(/[^A-Z0-9\/-]/g, ''), 30), party_name: s(a.party_name, 60) });
      if (name === 'show_invoice') out.print = b(a.print);
      break;
    case 'list_parties': out.search = s(a.search, 60); break;
    case 'add_staff': Object.assign(out, { staff_name: s(a.staff_name, 40), login_id: s(String(a.login_id ?? '').toLowerCase().replace(/\s+/g, '.'), 32), password: s(a.password, 64) }); break;
    case 'eway_bill': Object.assign(out, { invoice_no: s(String(a.invoice_no ?? '').toUpperCase().replace(/\s/g, ''), 30), party_name: s(a.party_name, 60), open_portal: b(a.open_portal) }); break;
    case 'reply': out.text = s(a.text, 600) || 'Ji, batayiye kya karna hai?'; break;
    default: return null;
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export function callsFrom(json, raw = null) {
  const parts = (json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [];
  const found = raw ? raw.calls : parts.filter((p) => p.functionCall).map((p) => p.functionCall);   // v26: raw = { calls, text } from an OpenAI-style AI
  const calls = [];
  for (const f of found) {
    if (f && NAMES.has(f.name)) {
      const args = sanitizeCall(f.name, f.args);
      if (args) calls.push({ name: f.name, args });
    }
  }
  if (!calls.length) {
    const txt = raw ? String(raw.text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim() : parts.filter((p) => !p.thought).map((p) => p.text || '').join(' ').trim();
    for (const f of callsInText(txt)) {   // v57: a call the AI wrote as text is still a call, never shown raw
      if (f && NAMES.has(f.name)) { const args = sanitizeCall(f.name, f.args); if (args) calls.push({ name: f.name, args }); }
    }
  }
  if (!calls.length) {
    const txt = raw ? String(raw.text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim() : parts.filter((p) => !p.thought).map((p) => p.text || '').join(' ').trim();
    if (/^\s*[[{].*"name"\s*:/s.test(txt)) { calls.push({ name: 'reply', args: { text: 'Maaf kijiye, samajh nahi aaya. Dobara boliye — jaise "10 diary add karo, rate 50".' } }); return calls; }
    calls.push({ name: 'reply', args: { text: clip(txt, 600) || 'Maaf kijiye, samajh nahi aaya. Dobara boliye — jaise "Ramesh ko 10 bori cement 380 ka diya".' } });
  }
  return calls.slice(0, 6);
}

/* v32: clean up a sale the AI understood, using the user's own words —
   one bill per message, no repeated product, no "ke" inside names, no rate that is really the next qty,
   and the party from "party X ko" / "X ko 5 ..." when the AI left it out. */
const JOIN = new Set(['ke', 'ka', 'ki', 'wala', 'wale', 'wali']);
const LEAD = new Set(['hum', 'humne', 'hamne', 'humhumne', 'maine', 'mene', 'aaj', 'abhi', 'ne', 'party', 'customer', 'grahak', 'bhai', 'ji', 'sir', 'is', 'iss', 'ek', 'ye', 'yeh', 'wo', 'woh', 'mai', 'main', 'hamare', 'humare', 'apne', 'aapne', 'ab', 'phir', 'fir', 'aur', 'and']);
const title = (w) => w.charAt(0).toUpperCase() + w.slice(1);
export function cleanItemName(name, qty) {
  let w = String(name || '').trim().split(/\s+/).filter(Boolean);
  // v47: "Six Aquarium Filter" → "Aquarium Filter" (the number is the quantity, not part of the name)
  const NV = { ek: 1, one: 1, do: 2, two: 2, teen: 3, tin: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, chhah: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, ten: 10, eleven: 11, twelve: 12 };
  if (w.length > 1 && qty !== undefined && Number(qty) > 0) { const v = /^\d+$/.test(w[0]) ? Number(w[0]) : NV[w[0].toLowerCase()]; if (v === Number(qty)) w = w.slice(1); }
  if (w.length < 3) return w.join(' ');
  return w.filter((x, i) => !(i > 0 && i < w.length - 1 && JOIN.has(x.toLowerCase()))).join(' ');
}
export function partyFromText(text) {
  const t = String(text || '').replace(/[,.!?।]+/g, ' ').replace(/\s+/g, ' ').trim();
  let m = t.match(/\b(?:party|customer|grahak)\s+(?:ka naam\s+|name\s+)?([A-Za-z][\w&'-]*(?:\s+[A-Za-z][\w&'-]*){0,3}?)\s+(?:ko|ka|ke|ki|se|ne)\b/i);
  if (!m) m = t.match(/(?:^|\s)((?:[A-Za-z][\w&'-]*\s+){0,3}?[A-Za-z][\w&'-]*)\s+ko\s+\d/i);
  if (!m) return '';
  const w = m[1].split(' ').filter(Boolean);
  while (w.length && LEAD.has(w[0].toLowerCase())) w.shift();
  if (!w.length || w.length > 4) return '';
  return w.map((x) => (/^[a-z]/.test(x) ? title(x) : x)).join(' ');
}
export function fixSale(calls, text) {
  const t = ` ${String(text || '').toLowerCase().replace(/,/g, ' ')} `;
  const nums = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const esc = (r) => String(r).replace('.', '\\.');
  const marked = (r) => new RegExp(`(₹|rs\\.?|rupa\\w*|rate|price|@|bhav\\w*|daam)\\s*${esc(r)}(?![\\d.])|(?<![\\d.])${esc(r)}\\s*(ka|ke|ki|rs|rupa\\w*|₹|/-|wala|wale|wali|per|each|pe|par|me|mein|rupee\\w*)(?![a-z])`).test(t);
  const out = []; let sale = null;
  for (const c of calls) {
    if (c.name !== 'create_sale') { out.push(c); continue; }
    if (!sale) { sale = c; out.push(c); continue; }
    // a second create_sale in the same message (same or no party) → one bill
    if (!c.args.party_name || !sale.args.party_name || c.args.party_name.toLowerCase() === sale.args.party_name.toLowerCase()) {
      sale.args.items = (sale.args.items || []).concat(c.args.items || []);
      if (!sale.args.party_name) sale.args.party_name = c.args.party_name;
    } else out.push(c);
  }
  for (const c of out) {
    if (c.name !== 'create_sale') continue;
    const a = c.args, seen = new Set();
    a.items = (a.items || []).map((l) => ({ ...l, item_name: cleanItemName(l.item_name, l.qty) })).filter((l) => {
      const k = `${l.item_name.toLowerCase().replace(/[^a-z0-9]/g, '')}|${l.qty}`;
      if (seen.has(k)) return false; seen.add(k); return true;
    });
    a.items.forEach((l, i) => {
      if (!l.rate) return;
      const asQty = a.items.some((o, j) => j !== i && o.qty === l.rate);
      if (!nums.includes(l.rate) || (asQty && !marked(l.rate))) delete l.rate;
    });
    if (!a.party_name) { const p = partyFromText(text); if (p) a.party_name = p; }
  }
  return out;
}

/** Which shop may this caller act on? */
export async function resolveShop(sb, caller, body) {
  const role = caller.profile.role;
  let clientId;
  if (role === 'admin') {
    clientId = body.client_id;
    if (clientId === undefined || clientId === null || clientId === '') throw new HttpError(400, 'Pehle "Login as Client" se ek shop kholiye');
  } else if (role === 'client' || role === 'staff') clientId = caller.profile.client_id;
  else throw new HttpError(403, 'Not allowed');
  const [{ data: client, error }, gm] = await Promise.all([sb.from('clients').select('*').eq('id', clientId).maybeSingle(), geminiDefault(sb)]);
  if (error) throw new HttpError(500, error.message);
  if (!client) throw new HttpError(404, 'Shop not found');
  client._gemini_default = gm;
  if (role !== 'admin' && client.plan_status === 'Suspended') throw new HttpError(403, 'Account suspended — contact Pree Khata');
  if (role !== 'admin' && planPaused(client)) throw planPausedError();
  return client;
}

/** v11 default Gemini charge per AI message (app_settings.ai_gemini_rate · cached 60 s · 0 before v11 SQL) */
let gmCache = 0, gmAt = 0;
export async function geminiDefault(sb) {
  if (Date.now() - gmAt < 60000) return gmCache;
  try { const { data, error } = await sb.from('app_settings').select('ai_gemini_rate').eq('id', 1).maybeSingle(); gmCache = error ? 0 : Number((data || {}).ai_gemini_rate) || 0; } catch (e) { gmCache = 0; }
  gmAt = Date.now(); return gmCache;
}
export const resetGeminiDefault = () => { gmAt = 0; };
/** v6/v11 AI wallet: fee per AI message = (Gemini charge + service charge ai_rate) + GST. Super Admin's own use is free. */
export const aiFee = (c) => {
  if (!c || c.ai_rate === undefined || c.ai_rate === null) return 0;
  const gm = c.ai_gemini_rate !== undefined && c.ai_gemini_rate !== null && c.ai_gemini_rate !== '' ? Number(c.ai_gemini_rate) : Number(c._gemini_default) || 0;
  return Math.round((gm + Number(c.ai_rate)) * (1 + Number(c.ai_gst ?? 18) / 100) * 10000) / 10000;
};
/** v14: does this shop pay for this kind of AI call, and is there money left?  (token cost is known only after the call) */
export function walletOf(caller, client, kind = 'chat') {
  if (caller.profile.role === 'admin' || !client || client.wallet_balance === undefined) return { charged: false, fee: 0, balance: null, empty: false };
  const balance = Number(client.wallet_balance) || 0;
  if (client.ai_charge_chat === undefined) { const fee = aiFee(client); return { charged: fee > 0, fee, balance, empty: fee > 0 && balance < fee }; }   // before v14 SQL
  const on = kind === 'transcribe' ? client.ai_charge_voice === true : client.ai_charge_chat !== false;
  if (client.ai_price_mode === 'fixed') {     // v50: fixed ₹ per step (+GST) — voice rate / command rate
    const rate = on ? Number(kind === 'transcribe' ? client.ai_rate_voice ?? 0.35 : client.ai_rate_cmd ?? 0.35) || 0 : 0;
    const fee = Math.round(rate * (1 + Number(client.ai_gst ?? 18) / 100) * 10000) / 10000;
    return { charged: on && rate > 0, fee, balance, empty: on && rate > 0 && balance <= 0, v14: true, fixed: true };
  }
  const svc = client.ai_service_on !== false ? Number(client.ai_rate ?? 0.10) || 0 : 0;
  const charged = on && (client.ai_token_on !== false || svc > 0);
  const fee = Math.round(svc * (1 + Number(client.ai_gst ?? 18) / 100) * 10000) / 10000;   // the fixed part; the token part comes after
  return { charged, fee, balance, empty: charged && (balance <= 0 || balance < fee), v14: true };
}
export function walletEmptyError(w) {
  return Object.assign(new HttpError(402, `AI wallet mein balance khatam (₹${(w.balance || 0).toFixed(2)}). Pree Khata team se recharge karaiye — tab tak likhkar bhejiye, bina AI ke offline parser chalega.`), { code: 'WALLET_EMPTY', details: { balance: w.balance, fee: w.fee } });
}

/** v8: AI chat + mic switched OFF for this shop by the Super Admin */
export const aiOffError = () => Object.assign(new HttpError(403, 'Is shop ke liye AI chat / mic band hai (Super Admin). Likhkar bhejiye — offline parser chalega.'), { code: 'AI_OFF_CLIENT' });

/** v8: charge one spoken reply. Super Admin's own use is free. */
// v48: natural Indian voices (Sarvam Bulbul v3) — chosen by Super Admin (app_settings.speak_voice)
export const SARVAM_VOICES = { shubh: 'm', aditya: 'm', rahul: 'm', kabir: 'm', amit: 'm', varun: 'm', priya: 'f', neha: 'f', simran: 'f', ishita: 'f', shreya: 'f', kavya: 'f' };
const TTS_RS_PER_CHAR = 30 / 10000;   // Bulbul v3 list price (Dec 2026)
async function sarvamTTS(key, speaker, text) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://api.sarvam.ai/text-to-speech', { method: 'POST', signal: ctl.signal, headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, target_language_code: 'hi-IN', speaker, model: 'bulbul:v3', pace: 1.05, speech_sample_rate: 16000 }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.audios) || !j.audios[0]) throw new Error((j.error && (j.error.message || j.error)) || j.message || `Sarvam voice error ${r.status}`);
    return j.audios[0];
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'Sarvam voice ne time par jawab nahi diya' : e.message); }
  finally { clearTimeout(timer); }
}
async function speak(caller, body) {
  const sb = serviceClient();
  const admin = caller.profile.role === 'admin';
  const voice = String(body.voice || '');
  const premium = voice.startsWith('sarvam:');
  const text = clip(body.text, premium ? 400 : 120);
  const free = admin || body.preview === true || body.greet === true;
  if (body.preview === true && !admin) throw new HttpError(403, 'Sirf Super Admin');
  const client = admin && !body.client_id ? null : await resolveShop(sb, caller, body);
  let audio = null;
  if (premium) {
    const spk = voice.slice(7);
    if (!SARVAM_VOICES[spk]) throw new HttpError(400, 'Yeh awaaz nahi mili');
    if (!text) throw new HttpError(400, 'text required');
    const setup = await loadSetup(sb), p = setup.providers.sarvam;
    if (!p || !p.key || p.enabled === false) return { ok: false, fallback: true, error: 'Sarvam key set nahi hai (AI Setup keys)' };
    try { audio = await sarvamTTS(p.key, spk, body.greet === true ? text.slice(0, 160) : text); }
    catch (e) { return { ok: false, fallback: true, error: e.message }; }
    const inr = Math.round(text.length * TTS_RS_PER_CHAR * 1e6) / 1e6;
    logUsageCost(sb, { clientId: client ? client.id : null, userId: caller.user.id, userName: caller.profile.display_name || caller.profile.login_id, note: `Speak (${spk}): ${text.slice(0, 80)}`,
      kind: 'speak', model: 'sarvam bulbul:v3', cost: { inr, usd: inr / 86, rate: { in: 0, audio: 0, out: 0, cache: 0 }, usd_inr: 86 }, free }).catch(() => {});
  }
  if (free || !client) return { ok: true, fee: 0, free: true, audio };
  const args = { p_client: String(client.id), p_user: caller.user.id, p_by: `${(caller.profile.display_name || '').trim() || caller.profile.login_id}`, p_note: `Speak${premium ? ' (premium voice)' : ''}: ${clip(text, 80)}` };
  let { data, error } = await sb.rpc('pk_wallet_charge_speak', premium ? { ...args, p_premium: true } : args);
  if (error && premium && /p_premium|function|schema cache/i.test(error.message)) ({ data, error } = await sb.rpc('pk_wallet_charge_speak', args));   // before v25 SQL
  if (error) {
    if (/WALLET_EMPTY/.test(error.message)) throw Object.assign(new HttpError(402, `AI wallet mein balance khatam (₹${(Number(client.wallet_balance) || 0).toFixed(2)}) — bolna band. Pree Khata team se recharge karaiye.`), { code: 'WALLET_EMPTY' });
    if (/SPEAK_OFF/.test(error.message)) throw Object.assign(new HttpError(403, 'AI Speaking band hai (Super Admin).'), { code: 'SPEAK_OFF' });
    if (/pk_wallet_charge_speak|does not exist|schema cache/i.test(error.message)) throw Object.assign(new HttpError(501, 'AI Speaking ke liye supabase/v8-upgrade.sql chalaiye'), { code: 'NO_SPEAK' });
    throw new HttpError(500, error.message);
  }
  if (data && data.balance !== undefined && data.balance !== null) await walletLow(sb, client, Number(data.balance), WALLET_LOW_AT);
  return { ok: true, fee: Number(data && data.fee) || 0, balance: data ? Number(data.balance) : null, audio };
}

/** v50: a command the app understood WITHOUT AI (offline reader) → the shop's fixed command rate + GST.
    Never blocks the command: an empty wallet only records the unpaid part (Super Admin sees it). */
async function chargeCommand(caller, body) {
  if (caller.profile.role === 'admin') return { ok: true, charge: null };          // Super Admin's own use is free
  const sb = serviceClient();
  const client = await resolveShop(sb, caller, body);
  if (client.ai_price_mode !== 'fixed') return { ok: true, charge: null };
  const who = `${(caller.profile.display_name || '').trim() || caller.profile.login_id}${caller.profile.role === 'staff' ? ' (staff)' : ''}`;
  const { data, error } = await sb.rpc('pk_wallet_charge_command', { p_client: String(client.id), p_user: caller.user.id, p_by: who, p_note: clip(body.message, 120) || 'Command' });
  if (error) { if (/pk_wallet_charge_command|does not exist|schema cache/i.test(error.message)) return { ok: true, charge: null }; throw new HttpError(500, error.message); }
  const charge = { fee: Number(data && data.fee) || 0, balance: data && data.balance !== undefined && data.balance !== null ? Number(data.balance) : null };
  if (charge.balance !== null) await walletLow(sb, client, charge.balance, WALLET_LOW_AT);
  return { ok: true, charge };
}

export default handler(async (req, body) => {
  const caller = await getCaller(req);
  if (body.action === 'status') {
    let wallet = null, clientAiOff = false;
    if (caller.profile.role !== 'admin' || body.client_id) {
      try { const c = await resolveShop(serviceClient(), caller, body); clientAiOff = c.ai_enabled === false; const w = walletOf(caller, c); wallet = w.balance === null ? null : { balance: w.balance, fee: w.fee, empty: w.empty }; } catch (e) { wallet = null; }
    }
    const setup = await loadSetup(serviceClient());
    const ready = jobReady(setup, 'brain');
    return { ai: ready && !clientAiOff, ai_client_off: clientAiOff, model: ready ? jobLabel(setup, 'brain') : null, label: ready ? jobLabel(setup, 'brain') : null, wallet };
  }
  if (body.action === 'speak') return speak(caller, body);
  if (body.action === 'charge_command') return chargeCommand(caller, body);
  const setup = await loadSetup(serviceClient());     // v26: which AI is the brain (Super Admin → AI Setup keys)
  if (!jobReady(setup, 'brain')) { const e = new HttpError(501, 'AI brain set nahi hai — Super Admin → AI Setup keys mein key daaliye (ya Vercel mein GEMINI_API_KEY)'); e.code = 'NO_AI'; throw e; }

  const message = clip(body.message, 800);
  if (!message) throw new HttpError(400, 'message required');
  const sb = serviceClient();
  // Speed: the shop row and the shop's data are read in ONE parallel round trip.
  const role = caller.profile.role;
  const cid = role === 'admin' ? body.client_id : caller.profile.client_id;
  const known = cid !== undefined && cid !== null && cid !== '';
  const PUR = body.purpose === 'purchase';   // v55: Purchase tab → suppliers instead of customers, purchase function only
  const [client, wh, it, pa, bl] = await Promise.all([
    resolveShop(sb, caller, body),
    known ? sb.from('warehouses').select('id,name').eq('client_id', cid).limit(100) : { data: [] },
    known ? sb.from('items').select('name,unit,rate,stock,warehouse_id').eq('client_id', cid).limit(500) : { data: [] },
    known ? (PUR ? sb.from('suppliers').select('name').eq('client_id', cid).limit(500).then((r) => (r.error ? { data: [] } : r)) : sb.from('parties').select('name').eq('client_id', cid).limit(500)) : { data: [] },
    known && !PUR ? sb.from('bills').select('invoice_no,party_name,total_amount').eq('client_id', cid).not('invoice_no', 'is', null).order('sale_date', { ascending: false }).limit(60) : { data: [] },
  ]);
  if (client.ai_enabled === false) throw aiOffError();
  const wallet = walletOf(caller, client);
  if (wallet.empty) throw walletEmptyError(wallet);
  for (const r of [wh, it, pa]) if (r.error) throw new HttpError(500, r.error.message);
  const recent = new Map();
  for (const b of (bl && !bl.error && bl.data) || []) { const g = recent.get(b.invoice_no) || { p: b.party_name, t: 0 }; g.t += Number(b.total_amount) || 0; recent.set(b.invoice_no, g); }
  const whName = Object.fromEntries((wh.data || []).map((w) => [String(w.id), w.name]));
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6)
    .map((h) => `${h && h.from === 'me' ? 'User' : 'Assistant'}: ${clip(h && h.text, 200)}`).filter((l) => l.length > 6).join('\n');
  const ctx = {
    shop: clip(client.business_name, 80), role: caller.profile.role, history,
    pending: ['sale', 'payment', 'paycard', 'action', 'share'].includes(body.pending) ? body.pending : '',
    items: (it.data || []).map((i) => `${clip(i.name, 60)} | ${clip(i.unit, 12)} | ${Number(i.rate) || 0} | ${clip(whName[String(i.warehouse_id)] || '-', 30)} | ${Number(i.stock) || 0}`),
    parties: (pa.data || []).map((p) => clip(p.name, 50)),
    warehouses: (wh.data || []).map((w) => clip(w.name, 40)),
    bills: [...recent.entries()].slice(0, 12).map(([k, g]) => `${clip(k, 30)} | ${clip(g.p, 30)} | ${Math.round(g.t)}`),
  };

  try {
    const system = PUR ? purchasePrompt(ctx) : systemPrompt(ctx);
    const tools = PUR ? PURCHASE_TOOLS : TOOLS;
    const res = await runJob(sb, setup, 'brain', async (p) => {
      if (p.kind !== 'gemini') { const r = await openAiChat(p, { system, message, tools }); return { raw: r, model: r.model, tokens: r.tokens }; }
      const { model, json } = await geminiGenerate({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: message }] }],
        tools: [{ functionDeclarations: tools }],
        toolConfig: { functionCallingConfig: { mode: 'ANY' } },
        generationConfig: { temperature: 0 },
      }, { key: p.key, models: geminiModelsFor(p, 'brain', geminiModels()) });
      return { json, model };
    });
    const model = res.model;
    const calls = PUR ? callsFrom(res.json, res.raw).filter((c) => c.name === 'create_purchase' || c.name === 'reply') : fixSale(callsFrom(res.json, res.raw), message);
    const who = `${(caller.profile.display_name || '').trim() || caller.profile.login_id}${caller.profile.role === 'staff' ? ' (staff)' : caller.profile.role === 'admin' ? ' (admin)' : ''}`;
    const note = `${res.backup ? '[Gemini backup] ' : ''}${PUR ? '[Kharid] ' : ''}${message}`.slice(0, 120);
    const usage = res.json
      ? await logUsage(sb, { clientId: client.id, userId: caller.user.id, userName: who, note, kind: 'chat', model, json: res.json, free: !wallet.charged })   // real Gemini cost
      : await logUsageCost(sb, { clientId: client.id, userId: caller.user.id, userName: who, note, kind: 'chat', model, free: !wallet.charged, tokens: res.tokens, cost: await costOfProvider(sb, res.provider, { tokens: res.tokens }) });
    let charge = null;
    if (wallet.charged && wallet.v14) {
      charge = await chargeTokens(sb, { client, caller, kind: 'chat', usage, note: `AI: ${message.slice(0, 80)}`, meta: { model, calls: calls.map((c) => c.name) } });
      if (charge && charge.missing) charge = null;      // SQL not run yet → old way below
    }
    if (wallet.charged && !charge) {
      const { data: ch, error: chErr } = await sb.rpc('pk_wallet_charge_ai', { p_client: String(client.id), p_user: caller.user.id, p_by: `${(caller.profile.display_name || '').trim() || caller.profile.login_id}`, p_note: `AI: ${message.slice(0, 80)}`, p_meta: { model, calls: calls.map((c) => c.name) } });
      charge = chErr ? { error: /WALLET_EMPTY/.test(chErr.message) ? 'WALLET_EMPTY' : chErr.message } : ch;
    }
    if (charge && !charge.error) charge = { fee: Number(charge.fee) || 0, balance: charge.balance === undefined ? null : Number(charge.balance) };
    if (charge && !charge.error && charge.balance !== null) await walletLow(sb, client, charge.balance, WALLET_LOW_AT);   // v37 (sent once a day)   // v16: the shop sees only what was charged — never the token / Gemini part
    return { ok: true, model, client_id: client.id, calls, charge };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e.code === 'NO_AI') throw Object.assign(new HttpError(501, e.message), { code: 'NO_AI' });
    if (e.code === 'AI_KEY') throw Object.assign(new HttpError(502, `AI ne key reject ki: ${e.message} — Super Admin → AI Setup keys check kariye`), { code: 'AI_KEY' });
    throw Object.assign(new HttpError(502, `AI busy: ${e.message}`), { code: 'AI_FAIL' });
  }
});
