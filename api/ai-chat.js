// POST /api/ai-chat — understands one WhatsApp-simulator message (voice or text, Hindi / Hinglish / English)
// with Gemini Function Calling and returns the actions to run. The browser then shows a card for each
// action and saves it with the user's own login (Row Level Security), so nothing here writes data.
//
// body: { action?: 'status' | 'speak', message, client_id, history?: [{ from: 'me'|'bot', text }], pending?: 'sale'|'payment'|'paycard'|'action' }
// v8: action 'speak' charges ONE spoken reply (speaking fee + GST) from the shop's AI wallet — the voice itself
//     is made by the browser (free hi-IN speech), so no extra paid API key is needed.
// Scoping: Super Admin must send client_id (the shop being viewed). Shop owners / staff are ALWAYS
// limited to their own shop — any client_id they send is ignored.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handler, getCaller, serviceClient, HttpError, planPaused, planPausedError } from './_lib/common.js';
import { geminiGenerate, geminiModels, logUsage, chargeTokens, WALLET_LOW_AT } from './_lib/gemini.js';
import { walletLow } from './_lib/push.js';
import { loadSetup, jobReady, jobLabel, runJob, openAiChat, geminiModelsFor, costOfProvider, logUsageCost, callsInText } from './_lib/ai-providers.js';

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const N = (description) => ({ type: 'NUMBER', description });

/* v66: tool texts kept short (they are sent with EVERY message) — every rule is still here or in RULES. */
export const TOOLS = [
  { name: 'create_sale', description: 'Sale bill: goods sold to a party. Deducts stock, updates udhaar.',
    parameters: { type: 'OBJECT', properties: {
      party_name: S('Buyer named in the message ("Ramesh ko…" → "Ramesh"); exact PARTIES name if clearly the same. Empty only for a cash counter sale.'),
      items: { type: 'ARRAY', description: 'One entry per product', items: { type: 'OBJECT', properties: {
        item_name: S('Exact ITEMS name if clearly the same, else the spoken name'),
        qty: N('Quantity'), unit: S('Unit spoken (bori, carton, kg…)'),
        rate: N('Price per unit if spoken ("380 ka", "@50", "rate 65", "8 rupaye ke hisaab se" = 8). Spoken price wins.'),
        line_total: N('Whole amount of this line if spoken as a total') }, required: ['item_name'] } },
      payment_mode: S('cash / online (UPI, bank) = paid fully; udhaar = credit; partial = some paid now; unspecified = not said', { enum: ['cash', 'online', 'udhaar', 'partial', 'unspecified'] }),
      amount_paid: N('Money received now (partial only)'),
      paid_full: { type: 'BOOLEAN', description: 'Whole bill paid now' },
      udhaar_amount: N('Only this much stays udhaar on this bill'),
      phone: S('10-digit mobile said for this party / to send the bill. Never a qty or price.') }, required: ['items'] } },
  { name: 'confirm', description: 'Answer to the PENDING confirmation: yes = haan / save / kar do / ok / theek hai; no = nahi / cancel / mat karo / galat.',
    parameters: { type: 'OBJECT', properties: { yes: { type: 'BOOLEAN', description: 'true = confirm, false = cancel' } }, required: ['yes'] } },
  { name: 'set_payment', description: 'Payment said AFTER a bill / about the pending bill or a party ("poora payment kiya", "300 udhaar likh do").',
    parameters: { type: 'OBJECT', properties: { paid_full: { type: 'BOOLEAN', description: 'Whole amount paid' }, udhaar_amount: N('Amount that stays udhaar'),
      party_name: S('Party, if named'), invoice_no: S('Bill number, if said') } } },
  { name: 'record_payment', description: 'Money received from a party against udhaar ("Ramesh ne 2000 jama kiye").',
    parameters: { type: 'OBJECT', properties: { party_name: S('Who paid'), amount: N('Amount'), mode: S('Mode', { enum: ['cash', 'upi', 'bank', 'other'] }) }, required: ['party_name', 'amount'] } },
  { name: 'add_udhaar', description: 'Add old dues / udhaar to a party without a bill.',
    parameters: { type: 'OBJECT', properties: { party_name: S('Party'), amount: N('Amount'), note: S('Reason') }, required: ['party_name', 'amount'] } },
  { name: 'check_udhaar', description: 'Pending udhaar of one party, or all parties if none named.',
    parameters: { type: 'OBJECT', properties: { party_name: S('Party; empty = all') } } },
  { name: 'check_stock', description: 'Live stock of one item, low stock, or all.',
    parameters: { type: 'OBJECT', properties: { item_name: S('Item; empty = all'), low_only: { type: 'BOOLEAN', description: 'Asking for low / kam / khatam stock' }, warehouse_name: S('Godown') } } },
  { name: 'add_item', description: 'Add a NEW item to stock.',
    parameters: { type: 'OBJECT', properties: { item_name: S('Name'), rate: N('Selling rate'), purchase_rate: N('Purchase rate'),
      opening_stock: N('Opening stock qty'), unit: S('Unit'), warehouse_name: S('Godown'),
      gst_percent: N('GST % (0, 5, 12, 18, 28)'), hsn_code: S('HSN code') }, required: ['item_name'] } },
  { name: 'update_item_rate', description: 'Change sale and/or purchase rate of an existing item.',
    parameters: { type: 'OBJECT', properties: { item_name: S('Existing item'), sale_rate: N('New selling rate'), purchase_rate: N('New purchase rate') }, required: ['item_name'] } },
  { name: 'add_warehouse', description: 'Create a godown / warehouse.',
    parameters: { type: 'OBJECT', properties: { name: S('Name'), address: S('Address') }, required: ['name'] } },
  { name: 'list_warehouses', description: 'List godowns.' },
  { name: 'add_party', description: 'Add a new party / customer, with opening balance (purana udhaar) if said.',
    parameters: { type: 'OBJECT', properties: { name: S('Name'), phone: S('Mobile'), gstin: S('GSTIN'), address: S('Address / city'),
      opening_balance: N('Purana udhaar, only if said') }, required: ['name'] } },
  { name: 'show_invoice', description: 'Show (or print) ONE bill by number, or the latest bill of a party.',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill number as said (GT-0012, GT0012, 12)'), party_name: S('Party, if no number'),
      print: { type: 'BOOLEAN', description: 'print / chhapo' } } } },
  { name: 'delete_invoice', description: 'Delete a bill (the app asks to confirm).',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill number as said'), party_name: S('Party, if no number') } } },
  { name: 'edit_invoice', description: 'Edit / correct an existing bill.',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill number as said'), party_name: S('Party, if no number') } } },
  { name: 'list_parties', description: 'List or search parties.',
    parameters: { type: 'OBJECT', properties: { search: S('Name / phone; empty = all') } } },
  { name: 'add_staff', description: 'Create a staff login.',
    parameters: { type: 'OBJECT', properties: { staff_name: S('Name'), login_id: S('User ID, only if said'), password: S('Password, only if said') }, required: ['staff_name'] } },
  { name: 'eway_bill', description: 'E-Way Bill for a bill, or open the govt portal.',
    parameters: { type: 'OBJECT', properties: { invoice_no: S('Bill number'), party_name: S('Party whose latest bill'), open_portal: { type: 'BOOLEAN', description: 'Only open the portal' } } } },
  { name: 'reply', description: 'Greetings, questions, or ONE short clarifying question when nothing else fits. Hinglish (Roman) by default.',
    parameters: { type: 'OBJECT', properties: { text: S('Short reply') }, required: ['text'] } },
];
/* v55: Purchase tab (AI side) — goods BOUGHT from a supplier. Only these two functions there. */
export const PURCHASE_TOOLS = [
  { name: 'create_purchase', description: 'Purchase bill: goods bought FROM a supplier (stock goes up).',
    parameters: { type: 'OBJECT', properties: {
      supplier_name: S('Supplier ("Sharma Traders se liya" → "Sharma Traders"); exact SUPPLIERS name if clearly the same'),
      supplier_bill_no: S('Supplier\'s bill number, only if said'),
      items: { type: 'ARRAY', description: 'One entry per product', items: { type: 'OBJECT', properties: {
        item_name: S('Exact ITEMS name if clearly the same, else the spoken name'),
        qty: N('Quantity'), unit: S('Unit spoken'),
        rate: N('Purchase price per unit, only if spoken'),
        line_total: N('Whole amount of this line if spoken as a total') }, required: ['item_name'] } },
      payment_mode: S('paid = whole bill paid now; unpaid = nothing paid / baaki; partial = some paid; unspecified = not said', { enum: ['paid', 'unpaid', 'partial', 'unspecified'] }),
      pay_method: S('How paid, only if said', { enum: ['cash', 'upi', 'bank', 'cheque', 'other'] }),
      amount_paid: N('Money paid now (partial only)') }, required: ['items'] } },
  TOOLS.find((t) => t.name === 'reply'),
];
const NAMES = new Set([...TOOLS, ...PURCHASE_TOOLS].map((t) => t.name));

/* ---------- v66: prompt = STATIC rules first (same bytes for every shop → provider prompt cache),
   then the shop's data + the message in the user turn. Only items / parties that match the message go. ---------- */
export const RULES = `You are the billing assistant in the WhatsApp-style chat of an Indian shop. Messages are short, often voice-typed Hindi (Devanagari), Hinglish or English with typos.
ALWAYS answer by calling one or more functions. Plain text only inside reply.
Rules:
- Use only the SHOP DATA in the user turn. Map a spoken name to the exact listed name when it clearly is the same ("simant"→"Cement", "rames"→"Ramesh Kumar"). Not listed → keep the spoken name (the app offers "add new"); never swap it for a different listed item.
- Numbers: ek=1 do=2 teen=3 char=4 paanch=5 das=10 bees=20 pachas=50 sau=100 dedh sau=150 dhai sau=250 hazaar=1000 "das hazaar"=10000 lakh=100000 1.5k=1500.
- Ignore fillers: aaj, kal, maine, humne, ko, ka, ke, ki, diya, diye, bheja, becha, bill banao, bhai, ji, rupaye, rs.
- "X ko … diya / becha / bill" = create_sale for party X ("humne party Sachin Accessories ko …" → "Sachin Accessories"). "X ne … diye / jama / mile" with only money = record_payment.
- A number right BEFORE a product is its qty, never the rate of the product before it ("5 Boat charger 6 Realme earphone" = qty 5, qty 6, no rates). Never invent rates, qty, phone, GSTIN or passwords.
- Item names: brand + product, drop ke / ka / ki ("Boat ke charger" → "Boat Charger"). ONE create_sale with one items entry PER product, never merge or drop one ("10 bori cement 380 ka 5 box tiles 450 ka" = 2 items). Several requests → several calls in order.
- payment_mode: udhaar / baaki / credit → udhaar; cash / nakad → cash; UPI / GPay / PhonePe / Paytm / bank → online; "2000 diye baaki udhaar" → partial + amount_paid 2000; not said → unspecified. "poora payment / pure paise de diye / full payment / cash de diya" = paid_full; "300 udhaar / 300 rupaye baaki" = udhaar_amount 300 — inside a new sale on create_sale, about an earlier or pending bill via set_payment.
- A 10-digit mobile in a bill sentence → create_sale.phone, never qty / rate.
- Bill numbers look like GT-0012, GT0012, "bill 12" — copy as said. delete / hatao / cancel / mitao → delete_invoice; dikhao / details / kholo / kya hai → show_invoice; print / chhapo → show_invoice print true; edit / badlo / sudharo / galat hai → edit_invoice. Never delete without a number or party.
- "nayi party X 9876543210 purana udhaar 5000" → add_party opening_balance 5000. "naya item X 50 box 450 rate 18% GST Main godown" → add_item.
- PENDING in SHOP DATA: a plain yes / no answer → confirm; payment words → set_payment.
- Unclear → reply with ONE short friendly Hinglish question that gives an example of what to say.`;
export const PURCHASE_RULES = `You record PURCHASE bills (goods an Indian shop BOUGHT from a supplier) in its billing app. Messages are short, often voice-typed Hindi (Devanagari), Hinglish or English with typos.
ALWAYS answer by calling a function: create_purchase for any purchase; reply only to ask ONE short question when nothing can be understood.
Rules:
- "X se liya / kharida / mangwaya / aaya / purchase kiya", "X ka maal aaya", "bought from X" → supplier_name X. Never treat the supplier as a customer.
- Numbers: ek=1 do=2 teen=3 char=4 paanch=5 das=10 bees=20 pachas=50 sau=100 hazaar=1000 lakh=100000. A number right BEFORE a product is its qty.
- One items entry PER product, never merge or drop one. Item names: brand + product. Use the exact ITEMS name from SHOP DATA when it clearly is one; else keep the spoken name.
- Never invent rates or qty that were not said.
- payment: "poora de diya / paid / payment kar diya" → paid; "baaki / udhaar / abhi nahi diya" → unpaid; "500 de diye" → partial with amount_paid 500; not said → unspecified.`;

/* --- which shop data goes with this message (v66) --- */
const DEVA = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n', '़': '', '्': '', 'ः': 'h', 'ॉ': 'o', 'ृ': 'ri' };
const roman = (s) => String(s || '').toLowerCase().replace(/[\u0900-\u097F]/g, (ch) => DEVA[ch] ?? '');
const words = (s) => roman(s).replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w));
/** sound skeleton: "cement" / "simant" / "सीमेंट" → "smnt" */
const skel = (w) => w.replace(/c(?=[eiy])/g, 's').replace(/ph/g, 'f').replace(/[ckq]/g, 'k').replace(/z/g, 'j').replace(/w/g, 'v').replace(/(.)\1+/g, '$1').replace(/[aeiouyh]/g, '');
function near(a, b) {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4)))) return true;
  const sa = skel(a), sb = skel(b);
  if (sa.length >= 2 && sa === sb) return true;
  if (a.length >= 5 && b.length >= 5 && Math.abs(a.length - b.length) <= 1) {   // one letter wrong
    let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
    return d + (a.length - i) + (b.length - j) <= 1;
  }
  return false;
}
/** the listed names that the message may mean (best first) — all of them when the list is small */
export function pickFor(msgText, list, nameOf, { all = 30, max = 25 } = {}) {
  if (list.length <= all) return list;
  const mw = [...new Set(words(msgText))];
  if (!mw.length) return [];
  const scored = [];
  for (const x of list) {
    const nw = words(nameOf(x)); let s = 0;
    for (const w of nw) if (mw.some((m) => near(m, w))) s += w.length >= 5 ? 2 : 1;
    if (s) scored.push([s, x]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, max).map((p) => p[1]);
}
const PENDING_TXT = {
  sale: 'a sale bill draft is waiting for the user\'s confirmation',
  paycard: 'the app asked "kitne paise mile" for the bill just saved',
  payment: 'a payment entry is waiting for confirmation',
  share: 'the app asked whether to send the bill on WhatsApp',
  action: 'an action is waiting for the user\'s confirmation',
};
/** v66: the user turn — shop data (compact) + the message */
export function userTurn(ctx, message) {
  const today = new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' });
  const L = [`SHOP DATA — shop "${ctx.shop}" · today ${today} · user: ${ctx.role === 'staff' ? 'staff member' : 'shop owner'}`];
  if (ctx.pending && PENDING_TXT[ctx.pending]) L.push(`PENDING: ${PENDING_TXT[ctx.pending]}.`);
  L.push(`ITEMS (name|unit): ${ctx.items.length ? ctx.items.join('; ') : '(none match — use the spoken name)'}`);
  L.push(`${ctx.purchase ? 'SUPPLIERS' : 'PARTIES'}: ${ctx.parties.length ? ctx.parties.join('; ') : '(none match — use the spoken name)'}`);
  if (ctx.warehouses && ctx.warehouses.length) L.push(`GODOWNS: ${ctx.warehouses.join('; ')}`);
  if (ctx.bills && ctx.bills.length) L.push(`RECENT BILLS (no|party|total): ${ctx.bills.join('; ')}`);
  if (ctx.history) L.push(`RECENT CHAT:\n${ctx.history}`);
  L.push(`MESSAGE:\n${message}`);
  return L.join('\n');
}
/** kept for older callers: the whole prompt as one text (rules + data) */
export function systemPrompt(ctx) { return `${RULES}\n\n${userTurn(ctx, '').replace(/\nMESSAGE:\n$/, '')}`; }
export function purchasePrompt(ctx) { return `${PURCHASE_RULES}\n\n${userTurn({ ...ctx, purchase: true }, '').replace(/\nMESSAGE:\n$/, '')}`; }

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
// v48: natural Indian voices — chosen by Super Admin (app_settings.speak_voice)
export const SARVAM_VOICES = { shubh: 'm', aditya: 'm', rahul: 'm', kabir: 'm', amit: 'm', varun: 'm', priya: 'f', neha: 'f', simran: 'f', ishita: 'f', shreya: 'f', kavya: 'f' };
/* v66: Bulbul v4 Flash (₹20 / 10,000 chars, was ₹30 on v3). v4 has its own persona voice IDs — the nearest one to
   each v3 voice the Super Admin picked. If v4 refuses (voice / model), v3 is used as before (and remembered 6 h). */
const V4_VOICE = { shubh: 'shubh_hi_ecomm', aditya: 'aditya_hi_conversational', rahul: 'shubh_hi_customer', kabir: 'ashok_hi_news', amit: 'anand_hi_documentary', varun: 'ratan_hi_latenight',
  priya: 'aparna_hi_customer', neha: 'roopa_hi_companion', simran: 'simran_hi_assistant', ishita: 'ishita_hi_ads', shreya: 'sanchita_hi_assistant', kavya: 'ritu_hi_customer_utility' };
const TTS = { v4: { model: 'bulbul:v4-flash', perChar: 20 / 10000 }, v3: { model: 'bulbul:v3', perChar: 30 / 10000 } };
let v4BadAt = 0;
async function ttsCall(key, body) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://api.sarvam.ai/text-to-speech', { method: 'POST', signal: ctl.signal, headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.audios) || !j.audios[0]) throw Object.assign(new Error((j.error && (j.error.message || j.error)) || j.message || `Sarvam voice error ${r.status}`), { status: r.status });
    return j.audios.join('');
  } catch (e) { throw Object.assign(new Error(e.name === 'AbortError' ? 'Sarvam voice ne time par jawab nahi diya' : e.message), { status: e.status }); }
  finally { clearTimeout(timer); }
}
/** → { audio (base64), mime, model, perChar } */
export async function sarvamTTS(key, speaker, text) {
  if (Date.now() - v4BadAt > 6 * 3600e3 && V4_VOICE[speaker]) {
    try {
      const audio = await ttsCall(key, { text, target_language_code: 'hi-IN', speaker: V4_VOICE[speaker], model: TTS.v4.model, pace: 1.05, speech_sample_rate: 22050, output_audio_codec: 'mp3' });
      return { audio, mime: 'audio/mpeg', model: TTS.v4.model, perChar: TTS.v4.perChar };
    } catch (e) { if (e.status === 400 || e.status === 404 || e.status === 422) v4BadAt = Date.now(); else throw e; }
  }
  const audio = await ttsCall(key, { text, target_language_code: 'hi-IN', speaker, model: TTS.v3.model, pace: 1.05, speech_sample_rate: 16000 });
  return { audio, mime: 'audio/wav', model: TTS.v3.model, perChar: TTS.v3.perChar };
}
/* v66: the same sentence in the same voice is made ONCE — kept on the server (memory + disk, 30 days) and on the phone.
   A reply that comes from the cache costs nothing to make and is not charged to the shop. */
const TTS_DIR = process.env.PK_TTS_CACHE || (existsSync('/opt/pree-khata') ? '/opt/pree-khata/tts-cache' : path.join(os.tmpdir(), 'pk-tts'));   // VPS: survives restarts
const memTTS = new Map();
const ttsKey = (voice, text) => crypto.createHash('sha1').update(`${voice}|${text}`).digest('hex');
async function ttsGet(k) {
  const m = memTTS.get(k); if (m) return m;
  try {
    const f = path.join(TTS_DIR, `${k}.json`), st = await fs.stat(f);
    if (Date.now() - st.mtimeMs > 30 * 864e5) return null;
    const v = JSON.parse(await fs.readFile(f, 'utf8'));
    if (v && v.audio) { memTTS.set(k, v); return v; }
  } catch (e) { /* not cached */ }
  return null;
}
async function ttsPut(k, v) {
  memTTS.set(k, v); if (memTTS.size > 300) memTTS.delete(memTTS.keys().next().value);
  try { await fs.mkdir(TTS_DIR, { recursive: true }); await fs.writeFile(path.join(TTS_DIR, `${k}.json`), JSON.stringify(v)); } catch (e) { /* disk full / read-only → memory only */ }
}
/** what the shop pays for one spoken reply (same formula as pk_wallet_charge_speak) — for the AI usage log */
async function speakFee(sb, client, premium) {
  try {
    const { data: s } = await sb.from('app_settings').select('speak_rate,speak_gst,speak_premium_rate').eq('id', 1).maybeSingle();
    const shop = client && client.speak_rate !== null && client.speak_rate !== undefined && client.speak_rate !== '' ? Number(client.speak_rate) : null;
    const pre = premium ? (shop ?? Number((s || {}).speak_premium_rate ?? 0.10)) : (shop ?? Number((s || {}).speak_rate ?? 0.05));
    return { pre, gst: Number((s || {}).speak_gst ?? 18) };
  } catch (e) { return null; }
}
async function speak(caller, body) {
  const sb = serviceClient();
  const admin = caller.profile.role === 'admin';
  const voice = String(body.voice || '');
  const premium = voice.startsWith('sarvam:');
  const text = clip(body.text, premium ? 400 : 120);
  let free = admin || body.preview === true || body.greet === true;
  if (body.preview === true && !admin) throw new HttpError(403, 'Sirf Super Admin');
  const client = admin && !body.client_id ? null : await resolveShop(sb, caller, body);
  let audio = null, mime = 'audio/wav', usageId = null, cached = false;
  if (premium) {
    const spk = voice.slice(7);
    if (!SARVAM_VOICES[spk]) throw new HttpError(400, 'Yeh awaaz nahi mili');
    if (!text) throw new HttpError(400, 'text required');
    const say = body.greet === true ? text.slice(0, 160) : text;
    const k = ttsKey(voice, say), hit = await ttsGet(k);
    if (hit) { audio = hit.audio; mime = hit.mime || mime; cached = true; free = true; }   // made before → ₹0, not charged
    else {
      const setup = await loadSetup(sb), p = setup.providers.sarvam;
      if (!p || !p.key || p.enabled === false) return { ok: false, fallback: true, error: 'Sarvam key set nahi hai (AI Setup keys)' };
      let t;
      try { t = await sarvamTTS(p.key, spk, say); } catch (e) { return { ok: false, fallback: true, error: e.message }; }
      audio = t.audio; mime = t.mime;
      ttsPut(k, { audio, mime, model: t.model }).catch(() => {});
      const inr = Math.round(say.length * t.perChar * 1e6) / 1e6;
      const u = await logUsageCost(sb, { clientId: client ? client.id : null, userId: caller.user.id, userName: caller.profile.display_name || caller.profile.login_id, note: `Speak (${spk}): ${say.slice(0, 80)}`,
        kind: 'speak', model: `sarvam ${t.model}`, cost: { inr, usd: inr / 86, rate: { in: 0, audio: 0, out: 0, cache: 0 }, usd_inr: 86 }, free });
      usageId = u && u.id;
    }
  }
  if (free || !client) return { ok: true, fee: 0, free: true, audio, mime, cached };
  const args = { p_client: String(client.id), p_user: caller.user.id, p_by: `${(caller.profile.display_name || '').trim() || caller.profile.login_id}`, p_note: `Speak${premium ? ' (premium voice)' : ''}: ${clip(text, 80)}` };
  let { data, error } = await sb.rpc('pk_wallet_charge_speak', premium ? { ...args, p_premium: true } : args);
  if (error && premium && /p_premium|function|schema cache/i.test(error.message)) ({ data, error } = await sb.rpc('pk_wallet_charge_speak', args));   // before v25 SQL
  if (error) {
    if (/WALLET_EMPTY/.test(error.message)) throw Object.assign(new HttpError(402, `AI wallet mein balance khatam (₹${(Number(client.wallet_balance) || 0).toFixed(2)}) — bolna band. Pree Khata team se recharge karaiye.`), { code: 'WALLET_EMPTY' });
    if (/SPEAK_OFF/.test(error.message)) throw Object.assign(new HttpError(403, 'AI Speaking band hai (Super Admin).'), { code: 'SPEAK_OFF' });
    if (/pk_wallet_charge_speak|does not exist|schema cache/i.test(error.message)) throw Object.assign(new HttpError(501, 'AI Speaking ke liye supabase/v8-upgrade.sql chalaiye'), { code: 'NO_SPEAK' });
    throw new HttpError(500, error.message);
  }
  const fee = Number(data && data.fee) || 0;
  // v66: the AI usage log now shows what the shop paid for this voice (before: always ₹0 customer charge)
  if (usageId && fee > 0) {
    const f = await speakFee(sb, client, premium), g = f ? f.gst : 18, pre = Math.round((fee / (1 + g / 100)) * 1e4) / 1e4;
    sb.from('pk_ai_usage').update({ charged: true, charge_service_inr: pre, charge_gst_pct: g, charge_gst_inr: Math.round((fee - pre) * 1e4) / 1e4, charge_total_inr: fee }).eq('id', usageId).then(() => {}, () => {});
  }
  if (data && data.balance !== undefined && data.balance !== null) await walletLow(sb, client, Number(data.balance), WALLET_LOW_AT);
  return { ok: true, fee, balance: data ? Number(data.balance) : null, audio, mime };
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
    known ? sb.from('items').select('name,unit').eq('client_id', cid).limit(2000) : { data: [] },
    known ? (PUR ? sb.from('suppliers').select('name').eq('client_id', cid).limit(2000).then((r) => (r.error ? { data: [] } : r)) : sb.from('parties').select('name').eq('client_id', cid).limit(2000)) : { data: [] },
    known && !PUR ? sb.from('bills').select('invoice_no,party_name,total_amount').eq('client_id', cid).not('invoice_no', 'is', null).order('sale_date', { ascending: false }).limit(60) : { data: [] },
  ]);
  if (client.ai_enabled === false) throw aiOffError();
  const wallet = walletOf(caller, client);
  if (wallet.empty) throw walletEmptyError(wallet);
  for (const r of [wh, it, pa]) if (r.error) throw new HttpError(500, r.error.message);
  const recent = new Map();
  for (const b of (bl && !bl.error && bl.data) || []) { const g = recent.get(b.invoice_no) || { p: b.party_name, t: 0 }; g.t += Number(b.total_amount) || 0; recent.set(b.invoice_no, g); }
  const hist = (Array.isArray(body.history) ? body.history : []).slice(-4);
  const history = hist.map((h) => `${h && h.from === 'me' ? 'User' : 'Assistant'}: ${clip(h && h.text, 160)}`).filter((l) => l.length > 6).join('\n');
  // v66: only the items / parties the message (or the last chat lines) can mean — the app matches names again itself
  const about = `${message} ${hist.filter((h) => h && h.from === 'me').map((h) => clip(h.text, 160)).join(' ')}`;
  const billTalk = /\b(bill|invoice|inv|bil)\b|बिल|[a-z]{1,4}-?\d{2,}/i.test(message);
  const ctx = {
    shop: clip(client.business_name, 80), role: caller.profile.role, history, purchase: PUR,
    pending: ['sale', 'payment', 'paycard', 'action', 'share'].includes(body.pending) ? body.pending : '',
    items: pickFor(about, it.data || [], (i) => i.name).map((i) => `${clip(i.name, 60)}|${clip(i.unit, 12)}`),
    parties: pickFor(about, pa.data || [], (p) => p.name, { all: 40, max: 15 }).map((p) => clip(p.name, 50)),
    warehouses: (wh.data || []).slice(0, 20).map((w) => clip(w.name, 40)),
    bills: billTalk ? [...recent.entries()].slice(0, 8).map(([k, g]) => `${clip(k, 30)}|${clip(g.p, 30)}|${Math.round(g.t)}`) : [],
  };

  try {
    const system = PUR ? PURCHASE_RULES : RULES;          // v66: same text for every shop → cached by the AI provider
    const turn = userTurn(ctx, message);                 // shop data + the message
    const tools = PUR ? PURCHASE_TOOLS : TOOLS;
    const res = await runJob(sb, setup, 'brain', async (p) => {
      if (p.kind !== 'gemini') { const r = await openAiChat(p, { system, message: turn, tools }); return { raw: r, model: r.model, tokens: r.tokens }; }
      const { model, json } = await geminiGenerate({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: turn }] }],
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
