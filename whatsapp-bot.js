/* =====================================================================
   Pree Khata — whatsapp-bot.js  (Dashboard)
   • Blue shop hero (shop, GST badge, warehouse switcher) + 3 KPI cards
   • Voice / Chat: Hindi/Hinglish/English. Mic (Gemini-style bar: waveform · ✕ cancel · ■ stop · ↑ send) = MediaRecorder →
     /api/transcribe (Gemini) → text goes INTO the typing box (not sent) so it can be checked first. Gemini function calling
     (/api/ai-chat, key stays on the server) decides the action; offline parser.js + bot-actions.js
     router when AI is off. Sale / payment cards here; every other action card in bot-actions.js.
     Everything is scoped to the shop being viewed (PK.client()) — greeting uses the SHOP name.
   • Live Bills (one row per invoice) with Collect (payments) and Print
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;
  const P = () => PK.parser;

  let savedLang = 'hi-IN'; try { savedLang = localStorage.getItem('pk-mic-lang') === 'en-IN' ? 'en-IN' : 'hi-IN'; } catch (e) { /* storage blocked */ }
  const ui = { warehouse: null, billsFilter: 'today', billsSearch: '', lang: savedLang };
  const chats = {};
  let aiOff = false, aiChecked = false, walletEmpty = false, walletMsg = '', aiLabel = 'Gemini AI';
  const billsCache = new Map();          // v7: last Live Bills per shop + filter → instant paint, refreshed in the background
  let aiStatus = { cid: null, at: 0 };    // v7: AI / wallet status re-used for 2 minutes
  PK.on('bill:saved', () => billsCache.clear());
  let nextNoAt = 0, nextNoVal = '';     // v21: next automatic bill number (hint in the Bill no. box)
  /* v21: unit of a bill line (Pcs, Kg, Ltr…) from its item — "5 Kg" in print, cards, Live Bills, History */
  PK.unitOf = (r) => {
    if (!r) return '';
    if (r.unit) return String(r.unit);
    const items = (PK.state && PK.state.items) || [];
    const it = (r.item_ref != null && items.find((i) => String(i.id) === String(r.item_ref)))
      || items.find((i) => i.name === r.item_name && (r.warehouse_id == null || String(i.warehouse_id) === String(r.warehouse_id)))
      || items.find((i) => i.name === r.item_name);
    return it && it.unit ? String(it.unit) : '';
  };
  PK.qtyU = (r) => { const u = PK.unitOf(r); return `${nf(r.qty)}${u ? ' ' + u : ''}`; };
  const cacheVer = () => (PK.cache ? PK.cache.ver() : null);
  const refreshAfter = (v0, rows, writes = 1) => (PK.cache && PK.cache.refreshRows ? PK.cache.refreshRows(v0, rows, writes) : PK.loadClientData());
  // v8: one live chat view at a time → module-level voice events reach it
  let liveUI = null;
  PK.on('voice:notice', (msg) => { if (liveUI) liveUI.setNote(msg, 'error'); });
  PK.on('voice:changed', () => { if (liveUI) liveUI.drawSpk(); });
  const now = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

  /* ---------------- helpers ---------------- */
  function scopedItems() {
    const S = PK.state;
    return ui.warehouse && ui.warehouse !== 'all' ? S.items.filter((i) => String(i.warehouse_id) === String(ui.warehouse)) : S.items;
  }
  function invoiceKey(b) { return b.invoice_no ? `inv|${b.invoice_no}` : `${b.sale_date}|${b.party_name}|${b.whatsapp_message || b.id}`; }
  function groupInvoices(rows) {
    const m = new Map();
    for (const b of rows) {
      const k = invoiceKey(b);
      const g = m.get(k) || { key: k, invoice_no: b.invoice_no, sale_date: b.sale_date, party_name: b.party_name, client_id: b.client_id, rows: [], total: 0, gst: 0, by: b.created_by_name, cash: PK.u.isCash(b.whatsapp_message), ewb: false };
      g.rows.push(b); g.total = r2(g.total + num(b.total_amount)); g.gst = r2(g.gst + num(b.gst_amount));
      if (b.currency === 'CNY') { g.cur = 'CNY'; g.fx = num(b.fx_rate); g.totalFc = r2((g.totalFc || 0) + num(b.total_fc)); }   // v55: ¥ bill
      if (b.eway_bill_no && b.eway_status !== 'CANCELLED') g.ewb = true;
      m.set(k, g);
    }
    return [...m.values()];
  }
  /** Invoice-level payment state (stored on every row by the database functions). */
  function payState(g) {
    const r0 = g.rows[0];
    let status = r0.payment_status;
    if (!status) status = PK.u.isCash(r0.whatsapp_message) ? 'paid' : 'udhaar';          // bills made before v4
    const paid = status === 'paid' && !num(r0.paid_amount) ? g.total : num(r0.paid_amount);
    return { status, paid, due: Math.max(0, r2(g.total - paid)) };
  }
  const statusOf = (g) => {
    const s = payState(g);
    return s.status === 'paid' ? ['green', 'Paid'] : s.status === 'partial' ? ['blue', `Partial · ${rs(s.due)} baaki`] : s.status === 'pending' ? ['amber', 'Payment pending'] : ['red', 'Udhaar'];
  };
  PK.payState = payState;

  /* ---------------- Invoice / print (shared: PK.showInvoice, PK.showBill) ---------------- */
  PK.showInvoice = async (rows) => {
    if (!rows || !rows.length) return;
    const b0 = rows[0];
    const c = PK.state.clients.find((x) => String(x.id) === String(b0.client_id)) || PK.client() || {};
    const g = groupInvoices(rows)[0];
    const ps = payState(g), paid = ps.paid;
    const party = PK.state.parties.find((p) => p.name === b0.party_name);
    const lines = rows.map((b) => { const total = num(b.total_amount), gst = num(b.gst_amount), taxable = r2(total - gst); return { b, total, gst, taxable, pct: taxable > 0 ? Math.round((gst / taxable) * 100) : 0 }; });
    const taxable = r2(lines.reduce((s, l) => s + l.taxable, 0));
    const [tone, label] = statusOf(g);
    const FX = g.cur === 'CNY', Y = (v) => PK.money(v, 'CNY');   // v55: ¥ bill → ¥ rates / amounts, ₹ value below
    const lr = (l) => (FX ? Y(l.b.rate_fc) : rs(l.b.rate)), la = (l) => (FX ? Y(l.b.total_fc) : rs(l.total)), gt = FX ? Y(g.totalFc) : rs(g.total);
    let pays = [];   // v59: money received against this bill, with mode
    if (b0.invoice_no) { try { const q = await PK.sb.from('payments').select('amount,mode,note,created_at').eq('client_id', b0.client_id).eq('invoice_no', b0.invoice_no).order('created_at'); pays = (q && !q.error && q.data) || []; } catch (e) { pays = []; } }
    const share = `*${c.business_name || ''}*\nBill: ${b0.invoice_no || PK.u.shortId(b0.id)}\nDate: ${PK.u.fmtDate(b0.sale_date)}\nParty: ${b0.party_name}\n\n${lines.map((l) => `• ${PK.qtyU(l.b)} × ${l.b.item_name} @ ${lr(l)} = ${la(l)}`).join('\n')}\n\n*Total: ${gt}*${FX ? ` (= ${rs(g.total)} @ ₹${nf(g.fx)})` : ''}\n\nDhanyavaad!`;
    const m = PK.modal({ title: 'Bill / Invoice', wide: true, body: `
      <div class="print-area border border-slate-200 rounded-2xl p-4 sm:p-6 text-[15px]">
        <div class="flex flex-wrap justify-between gap-3 border-b-2 border-slate-800 pb-3">
          <div class="flex items-center gap-3">${PK.logoHTML(c, 56)}
            <div><div class="font-head text-2xl font-extrabold leading-tight">${esc(c.business_name)}</div>
            <div class="text-sm text-slate-600">${esc([c.address, c.place, c.pincode].filter(Boolean).join(', ') || c.owner_name || '')}</div>
            ${g.gst > 0 && c.gstin ? `<div class="text-xs text-slate-500 font-mono">GSTIN ${esc(c.gstin)}</div>` : ''}</div>
          </div>
          <div class="text-right">
            <div class="font-head text-lg font-bold uppercase">${g.gst > 0 ? 'Tax Invoice' : 'Bill / Estimate'}</div>
            <div class="text-sm font-bold">No. ${esc(b0.invoice_no || PK.u.shortId(b0.id))}</div>
            <div class="text-sm text-slate-600 whitespace-nowrap">${esc(PK.u.fmtDate(b0.sale_date))}</div>
            ${FX ? '<div class="text-xs font-bold text-red-700">Currency: ¥ RMB</div>' : ''}
          </div>
        </div>
        <div class="py-3 text-sm"><span class="text-slate-500">Bill To:</span> <b>${esc(b0.party_name)}</b>${party && party.phone ? ' · ' + esc(party.phone) : ''}${party && party.gstin ? ` · <span class="font-mono">${esc(party.gstin)}</span>` : ''}</div>
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead><tr class="bg-slate-100"><th class="p-2 text-left">#</th><th class="p-2 text-left">Item</th><th class="p-2 text-right">Qty</th><th class="p-2 text-right">Rate</th>${g.gst > 0 ? '<th class="p-2 text-right">Taxable</th><th class="p-2 text-right">GST</th>' : ''}<th class="p-2 text-right">Amount</th></tr></thead>
          <tbody>${lines.map((l, i) => `<tr class="border-b border-slate-200"><td class="p-2">${i + 1}</td><td class="p-2 font-medium">${esc(l.b.item_name)}</td><td class="p-2 text-right whitespace-nowrap">${esc(PK.qtyU(l.b))}</td><td class="p-2 text-right whitespace-nowrap">${lr(l)}</td>${g.gst > 0 ? `<td class="p-2 text-right whitespace-nowrap">${rs(l.taxable)}</td><td class="p-2 text-right whitespace-nowrap">${l.pct}% · ${rs(l.gst)}</td>` : ''}<td class="p-2 text-right font-semibold whitespace-nowrap">${la(l)}</td></tr>`).join('')}</tbody>
        </table></div>
        <div class="flex flex-wrap justify-between gap-4 mt-4">
          <div class="text-sm max-w-sm">${FX ? '' : `<div class="text-slate-500">Amount in words</div><div class="font-semibold">${esc(PK.u.inWords(g.total))}</div>`}
            <div class="mt-2">${PK.badge(tone, label)}${paid > 0 && ps.status !== 'paid' ? ` <span class="text-xs text-slate-500">Mila ${rs(paid)}</span>` : ''}</div></div>
          <div class="text-sm min-w-[220px]">
            ${g.gst > 0 ? `<div class="flex justify-between"><span>Taxable value</span><span>${rs(taxable)}</span></div>` : ''}
            ${g.gst > 0 ? `<div class="flex justify-between"><span>CGST</span><span>${rs(g.gst / 2)}</span></div><div class="flex justify-between"><span>SGST</span><span>${rs(g.gst - r2(g.gst / 2))}</span></div>` : ''}
            <div class="flex justify-between border-t-2 border-slate-800 mt-1 pt-1 text-lg font-bold"><span>Kul / Total</span><span>${gt}</span></div>
            ${FX ? `<div class="flex justify-between text-slate-600"><span>₹ value (1 ¥ = ₹${esc(nf(g.fx))})</span><span class="font-semibold">${rs(g.total)}</span></div>` : ''}
          </div>
        </div>
        ${pays.length ? `<div class="mt-3 text-sm"><div class="font-semibold mb-1">Payment mila</div>${pays.map((y) => `<div class="flex justify-between gap-2 border-t border-slate-100 py-1"><span>${esc(PK.u.fmtDate(y.created_at))} · <b>${esc(String(y.mode || 'cash').toUpperCase())}</b>${y.note && !/^Manual bill$/i.test(y.note) ? ` · <span class="text-slate-500">${esc(String(y.note).slice(0, 60))}</span>` : ''}</span><b class="text-emerald-700 whitespace-nowrap">${rs(y.amount)}</b></div>`).join('')}
          <div class="flex justify-between gap-2 border-t border-slate-300 pt-1 font-semibold"><span>Baaki</span><span class="${ps.due > 0 ? 'text-red-700' : 'text-emerald-700'}">${rs(ps.due)}</span></div></div>` : ''}
        <div class="mt-4 text-sm"><span class="text-slate-500">Generated by:</span> <b>${esc(b0.created_by_name || 'Unknown (purana bill)')}</b>${b0.edited_by_name ? ` · <span class="text-slate-500">Edited by</span> <b>${esc(b0.edited_by_name)}</b>` : ''}${b0.eway_bill_no && b0.eway_status !== 'CANCELLED' ? ` · <span class="text-slate-500">E-Way</span> <b class="font-mono">${esc(b0.eway_bill_no)}</b>` : ''}</div>
        ${b0.whatsapp_message ? `<div class="mt-1 text-xs text-slate-500">Entry: “${esc(b0.whatsapp_message)}”</div>` : ''}
      </div>
      <div class="flex flex-wrap gap-2 mt-4 no-print">
        <button data-print class="${PK.cls.btn} bg-ink text-white hover:bg-slate-700">Print Bill</button>
        ${PK.share ? PK.share.buttons('sbill') : party && party.phone ? `<a class="${PK.cls.btn} bg-emerald-600 text-white hover:bg-emerald-700" target="_blank" rel="noopener" href="https://wa.me/91${esc(String(party.phone).replace(/\D/g, '').slice(-10))}?text=${encodeURIComponent(share)}">Send on WhatsApp</a>` : ''}
      </div>` });
    m.el.querySelector('[data-print]').onclick = () => window.print();
    if (PK.share) PK.share.bind(m.el, 'sbill', { text: () => share, phone: party && party.phone,   // v57: WhatsApp text + PDF of the bill
      pdf: () => ({ title: `${g.gst > 0 ? 'Tax Invoice' : 'Bill'} ${b0.invoice_no || PK.u.shortId(b0.id)}`, subtitle: `Bill To: ${b0.party_name}${party && party.gstin ? ` · GSTIN ${party.gstin}` : ''}`,
        lines: [`Date: ${PK.u.fmtDate(b0.sale_date)}`, `${label}${paid > 0 && ps.status !== 'paid' ? ` · Mila ${rs(paid)}` : ''}${b0.created_by_name ? ` · By ${b0.created_by_name}` : ''}`],
        head: ['#', 'Item', 'Qty', 'Rate', ...(g.gst > 0 ? ['Taxable', 'GST'] : []), 'Amount'],
        body: lines.map((l, i) => [String(i + 1), l.b.item_name, PK.qtyU(l.b), lr(l), ...(g.gst > 0 ? [rs(l.taxable), `${l.pct}% · ${rs(l.gst)}`] : []), la(l)]),
        foot: ['', 'Kul / Total', '', '', ...(g.gst > 0 ? [rs(taxable), rs(g.gst)] : []), gt], right: g.gst > 0 ? [2, 3, 4, 5, 6] : [2, 3, 4],
        note: FX ? '' : `Amount in words: ${PK.u.inWords(g.total)}`, fileName: `Bill-${b0.invoice_no || PK.u.shortId(b0.id)}` }) });
  };
  PK.showBill = async (b) => {
    if (!b) return;
    if (b.invoice_no) { try { const rows = await PK.db.run(PK.sb.from('bills').select('*').eq('client_id', b.client_id).eq('invoice_no', b.invoice_no)); if (rows.length) return PK.showInvoice(rows); } catch (e) {} }
    PK.showInvoice([b]);
  };

  /* ---------------- "X ne [ ____ ] diye" — payment against a bill ---------------- */
  async function recordInvoicePayment(g, amount, mode) {
    const v0 = cacheVer();
    const { data, error } = await PK.sb.rpc('pk_record_payment', { p_client: String(PK.state.clientId), p_invoice: g.invoice_no, p_party_name: g.party_name, p_amount: amount, p_mode: mode || 'cash', p_note: null });
    if (error) throw new Error(error.message);
    await refreshAfter(v0, { parties: [g.party_name] });
    PK.emit('bill:saved');
    return data;
  }
  const payResultText = (party, r) => (r.status === 'paid' ? `✅ ${party} se poora ${rs(r.paid)} mil gaya — bill Paid.`
    : r.status === 'partial' ? `✅ ${party} ne ${rs(r.paid)} diye. Baaki ${rs(r.remaining)} udhaar mein gaya.`
    : `📒 Poora ${rs(r.remaining)} ${party} ke udhaar mein gaya.`);
  function payForm(g, done) {
    const ps = payState(g);
    if (!g.invoice_no) return PK.toast('Purane bill (bina invoice no.) par Parties → Jama se payment lijiye', 'warn');
    const m = PK.modal({ title: ps.status === 'pending' ? 'Payment confirm kariye' : `Collect – ${g.party_name}`, body: `
      <form class="space-y-3">
        <div class="bg-slate-50 rounded-xl p-3 text-sm grid grid-cols-3 gap-2 text-center">
          <div><div class="text-xs text-slate-500">Bill</div><b>${rs(g.total)}</b></div><div><div class="text-xs text-slate-500">Mila</div><b>${rs(ps.paid)}</b></div><div><div class="text-xs text-slate-500">Baaki</div><b class="text-red-600">${rs(ps.due)}</b></div>
        </div>
        <label class="block text-lg"><b>${esc(g.party_name)}</b> ne <input name="amt" type="number" min="0" step="any" inputmode="decimal" class="inline-block w-36 h-11 px-3 mx-1 rounded-xl border-2 border-dashed border-wa text-center font-bold bg-white focus:outline-none focus:ring-2 focus:ring-wa/40" placeholder="${esc(String(ps.due))}"> diye</label>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-fill="${ps.due}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800">Poora ${rs(ps.due)}</button>
          ${ps.status === 'pending' ? `<button type="button" data-fill="0" class="${PK.cls.btnSm} bg-red-50 text-red-700">Kuch nahi (sab udhaar)</button>` : ''}
          <select name="mode" class="h-9 rounded-lg border border-slate-300 px-2 text-sm bg-white"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select>
        </div>
        <p class="text-xs text-slate-500">${ps.status === 'pending' ? 'Poora amount = Paid. Kam amount = baaki apne aap udhaar mein.' : 'Mila hua amount party ke udhaar se kam ho jayega.'}</p>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Confirm Payment</button>
      </form>` });
    const f = m.el.querySelector('form');
    m.el.querySelectorAll('[data-fill]').forEach((b) => (b.onclick = () => { f.elements.amt.value = b.dataset.fill; f.elements.amt.focus(); }));
    setTimeout(() => f.elements.amt.focus(), 40);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const raw = f.elements.amt.value.trim();
      const amt = raw === '' ? NaN : num(raw);
      const err = m.el.querySelector('[data-err]');
      if (!Number.isFinite(amt) || amt < 0 || (amt === 0 && ps.status !== 'pending')) { err.textContent = 'Amount likhiye'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
      try { const r = await recordInvoicePayment(g, amt, f.elements.mode.value); m.close(); PK.toast(payResultText(g.party_name, r)); if (done) done(r); }
      catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
    };
  }

  /* ---------------- Edit / Delete a bill → invoice-tools.js (v6 rules: series, E-Way lock, permissions) ---------------- */
  const editForm = (g, done) => PK.invoice.edit(g, done);
  const deleteBill = (g, done) => PK.invoice.remove(g, done);

  /* ---------------- Saving ---------------- */
  function newInvoiceNo(c) {
    const ini = String(c.business_name || 'PK').replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase().padEnd(2, 'K');
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const rnd = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
    return `${ini}${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}-${rnd}`;
  }
  function computeLines(d, gstOn) {
    return d.lines.map((l) => {
      const rr = P().resolveRate(l, l.item);
      const taxable = r2(l.qty * rr.rate), gstPct = num(l.item && l.item.gst_percent);
      const tax = gstOn ? r2((taxable * gstPct) / 100) : 0;
      return { ...l, rate: rr.rate, kind: rr.kind, guessed: rr.guessed, taxable, tax, gstPct, amountTotal: r2(taxable + tax) };
    });
  }
  async function commitSale(d) {
    const c = PK.client();
    const lines = computeLines(d, !!c.gst_enabled);
    const partyName = d.party.match ? d.party.match.name : d.party.newName;
    const v0 = cacheVer();
    // v8: "poora payment" → paid · "300 udhaar" → that much stays as udhaar, the rest is recorded as paid
    const total = r2(lines.reduce((s, l) => s + l.amountTotal, 0));
    // v59: "Poora mila" is saved as a payment with its mode (Cash / UPI / Bank) — shows in the ledger and on the bill
    const due = d.payMode === 'due' ? Math.max(0, num(d.dueAmt)) : d.payMode === 'full' ? 0 : null;
    const pay = d.payMode === 'full' && !(total > 0) ? 'paid' : d.payMode === 'udhaar' || (due !== null && due >= total) ? 'udhaar' : 'pending';
    const { data, error } = await PK.sb.rpc('pk_create_sale', {
      p_client: String(c.id), p_party_name: partyName, p_payment: pay, p_message: d.raw,
      p_lines: lines.map((l) => ({ item_id: String(l.item.id), qty: l.qty, rate: l.rate })),
    });
    if (error) throw new Error(error.message);
    let writes = 1;
    nextNoVal = '';
    const want = String(d.billNo || '').trim();
    if (want && want !== String(data.invoice_no)) {      // v21: the shop's own bill number
      const { data: rn, error: eR } = await PK.sb.rpc('pk_rename_invoice', { p_client: String(c.id), p_old: data.invoice_no, p_new: want });
      if (eR) data.renameError = eR.message; else { data.auto_no = data.invoice_no; data.invoice_no = rn.invoice_no; data.next_no = rn.next; data.series = rn.series; writes++; }
    }
    if (pay === 'pending' && due !== null) {               // paid now = total − udhaar → the rest goes to udhaar automatically
      const paidNow = r2(num(data.total) - due);
      const { error: e2 } = await PK.sb.rpc('pk_record_payment', { p_client: String(c.id), p_invoice: data.invoice_no, p_party_name: data.party_name || partyName, p_amount: Math.max(0, paidNow), p_mode: d.payHint || 'cash', p_note: d.raw || null });
      if (e2) throw new Error(`Bill ban gaya (${data.invoice_no}) par payment save nahi hua: ${e2.message}`);
      writes = 2; data.status = due <= 0.005 ? 'paid' : paidNow > 0 ? 'partial' : 'udhaar'; data.paid_now = Math.max(0, paidNow); data.due = due;
    }
    if (pay === 'paid') data.status = 'paid';
    data.handled = pay !== 'pending' || due !== null;
    await refreshAfter(v0, { items: lines.map((l) => l.item.id), parties: [partyName, data && data.party_name] }, writes);   // only the sold items + party
    PK.emit('bill:saved', data);   // v37: push.js tells the owner when staff made it
    return data;
  }
  PK.sale = { commit: (d) => commitSale(d), compute: computeLines };   // v53: the manual bill screen saves through the same path
  async function commitPayment(d) {
    const v0 = cacheVer();
    const { data, error } = await PK.sb.rpc('pk_record_payment', { p_client: String(PK.state.clientId), p_invoice: null, p_party_name: d.party.match.name, p_amount: d.amount, p_mode: d.mode || 'cash', p_note: d.raw || null });
    if (error) throw new Error(error.message);
    await refreshAfter(v0, { parties: [d.party.match.name] });
    return data.party_udhaar;
  }

  /* ---------------- v53: an open bill survives the phone's Back button and an app restart ---------------- */
  const OPEN_KINDS = ['confirm', 'paycard', 'ba', 'sharecard'];
  PK.botPending = () => Object.values(chats).some((list) => (list || []).some((m) => OPEN_KINDS.includes(m.kind) && (m.status === 'pending' || m.status === 'saving')));
  const chatKey = (k) => `pk.chat.${(PK.state.profile && PK.state.profile.id) || 'x'}.${k}`;
  let saveT = null;
  function saveChat(k) {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try {
        const list = (chats[k] || []).filter((m) => m.kind !== 'typing' && m.kind !== 'voice').slice(-60);
        localStorage.setItem(chatKey(k), JSON.stringify({ at: Date.now(), list }));
      } catch (e) { /* storage full / blocked → nothing saved */ }
    }, 250);
  }
  function loadChat(k) {
    try {
      const raw = localStorage.getItem(chatKey(k)); if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || !Array.isArray(o.list) || !o.list.length || Date.now() - o.at > 24 * 3600 * 1000) return null;
      const S = PK.state;
      for (const m of o.list) {
        if (m.status === 'saving') m.status = 'pending';
        const d = m.data;
        if (d && Array.isArray(d.lines)) for (const l of d.lines) if (l && l.item) { const f = (S.items || []).find((i) => String(i.id) === String(l.item.id)); l.item = f || l.item; }
        if (d && d.party && d.party.match) { const f = (S.parties || []).find((p) => String(p.id) === String(d.party.match.id)); if (f) d.party.match = f; }
      }
      return o.list;
    } catch (e) { return null; }
  }

  /* ---------------- View ---------------- */
  PK.register('bot', {
    async render(root) {
      const c = PK.client(), S = PK.state;
      if (!c) { root.innerHTML = ''; return; }
      if (ui.warehouse === null || (ui.warehouse !== 'all' && !S.warehouses.some((w) => String(w.id) === String(ui.warehouse)))) ui.warehouse = S.warehouses.length === 1 ? String(S.warehouses[0].id) : 'all';
      const key = String(c.id);
      const MANUAL = !!(PK.manual && PK.manual.on());   // v53: Manual billing (no AI)
      const PURTAB = !!(PK.purchase && PK.purchase.tab() === 'purchase');   // v55: Sale | Purchase tabs
      // Greeting always uses the ACTIVE SHOP's name (never the logged-in admin's name)
      const firstOpen = !chats[key];
      if (!chats[key]) { const back = loadChat(key); if (back) chats[key] = back; }   // v53: after Back / app restart the chat (and an open bill) comes back
      chats[key] = chats[key] || [{ from: 'bot', time: now(), text: `Namaste ${c.business_name || 'ji'}! 🙏\nBolkar ya likhkar sab yahin se kariye — bill, payment, udhaar, stock, naya item, rate, godown, party, staff login aur E-Way Bill.\n"help" likhiye poori list ke liye.` }];
      if (firstOpen && PK.vnote) {                     // v10: earlier voice notes (last 30 days) come back at the top
        PK.vnote.list(key).then((list) => {
          if (!list.length || !chats[key]) return;
          const day = (d) => { const x = new Date(d), t = new Date(); const y = new Date(t); y.setDate(t.getDate() - 1); return x.toDateString() === t.toDateString() ? 'Aaj' : x.toDateString() === y.toDateString() ? 'Kal' : PK.u.dmy(x); };
          const old = []; let last = '';
          for (const n of list) {
            const d = day(n.at); if (d !== last) { old.push({ from: 'sys', kind: 'sep', text: last ? d : `Pichhle voice notes · ${d}` }); last = d; }
            old.push({ from: 'me', kind: 'voice', note: n, time: new Date(n.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) });
          }
          old.push({ from: 'sys', kind: 'sep', text: 'Abhi' });
          chats[key].unshift(...old);
          if (document.getElementById('wb-msgs') && String((PK.client() || {}).id) === key) drawMsgs();
        });
      }

      const today = `${new Date().toLocaleDateString('en-IN', { weekday: 'long' })}, ${PK.u.dmy(new Date())}`;   // v64: dd/mm/yyyy
      root.innerHTML = `
      <div class="space-y-5">
        <section class="hero rounded-3xl p-5 sm:p-7 shadow-lg shadow-blue-600/20 relative overflow-hidden">
          <div class="absolute -right-10 -bottom-16 w-56 h-56 rounded-full bg-white/10"></div><div class="absolute right-24 -top-12 w-32 h-32 rounded-full bg-white/10"></div>
          <div class="relative flex flex-wrap items-center justify-between gap-4">
            <div class="flex items-center gap-4">
              <div class="bg-white rounded-2xl p-1 shadow">${PK.logoHTML(c, 52)}</div>
              <div>
                <div class="opacity-80 text-sm">${esc(today)}</div>
                <h1 class="font-head text-2xl sm:text-3xl font-extrabold leading-tight">${esc(c.business_name)}</h1>
                <div class="flex flex-wrap items-center gap-2 mt-1.5">
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${c.gst_enabled ? 'bg-emerald-400/90 text-emerald-950' : 'bg-black/15'}">GST ${c.gst_enabled ? 'ON' : 'OFF'}</span>
                  ${c.plan_status && c.plan_status !== 'Active' ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-300 text-amber-950">${esc(c.plan_status)}</span>` : ''}
                  ${c.owner_name ? `<span class="text-xs opacity-80">${esc(c.owner_name)}</span>` : ''}
                </div>
              </div>
            </div>
            <div class="relative flex flex-col gap-2 items-start">
              <div>${S.warehouses.length ? `<label class="block text-xs opacity-80 mb-1" for="wb-wh">Warehouse / Godown</label>
                <select id="wb-wh" class="h-11 min-w-[200px] rounded-xl bg-black/10 border border-white/40 px-3 font-semibold focus:outline-none focus:ring-2 focus:ring-white/60" style="color:inherit">
                  <option value="all" class="text-ink">Sab godown / All</option>${S.warehouses.map((w) => `<option value="${esc(w.id)}" class="text-ink">${esc(w.name)}</option>`).join('')}</select>`
              : `<button data-go="stock" class="h-11 px-4 rounded-xl bg-white text-wa-dark font-bold">+ Pehla warehouse banaiye</button>`}</div>
            </div>
          </div>
        </section>

        ${PK.purchase ? PK.purchase.barHTML() : ''}
        ${PURTAB ? '<div id="wb-purchase" class="space-y-5"></div>' : ''}
        <div id="wb-kpis" class="grid grid-cols-1 sm:grid-cols-3 gap-4 ${PURTAB ? 'hidden' : ''}"></div>

        ${MANUAL && !PURTAB ? `<section id="wb-manual" class="${PK.cls.card} p-4 sm:p-5"></section>` : ''}
        <div class="grid lg:grid-cols-12 gap-5 items-start ${PURTAB ? 'hidden' : ''}">
          <section class="lg:col-span-5 ${PK.cls.card} overflow-hidden flex flex-col ${MANUAL ? 'hidden' : ''}">
            <div class="px-4 py-3 border-b border-slate-100 flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-blue-50 text-wa grid place-items-center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></div>
              <div class="flex-1"><div class="font-head font-bold leading-tight">Voice / Chat Billing</div><div class="text-xs text-slate-500">Hindi · Hinglish · English — bolo ya likho</div></div>
              <span id="wb-ai" class="text-[11px] font-bold px-2 py-1 rounded-full bg-slate-100 text-slate-500">…</span>
            </div>
            <div id="wb-msgs" class="chatbg h-[400px] overflow-y-auto p-3 space-y-2"></div>
            <div id="wb-samples" class="border-t border-slate-100 bg-white px-3 pt-2 pb-1 flex gap-2 overflow-x-auto"></div>
            <div id="wb-listen" class="hidden" role="status" aria-live="polite"></div>
            <form id="wb-form" class="flex items-end gap-1.5 sm:gap-2 p-3">
              <textarea id="wb-input" rows="1" autocomplete="off" enterkeyhint="send" aria-label="Message" class="flex-1 min-h-[48px] max-h-36 py-3 px-4 rounded-3xl border border-slate-300 text-base leading-6 bg-white resize-none focus:outline-none focus:ring-2 focus:ring-wa/40 focus:border-wa" placeholder="Bolo ya likho: party, maal, qty, rate…"></textarea>
              <button type="button" id="wb-lang" class="h-10 sm:h-12 min-w-[40px] sm:min-w-[44px] px-2 rounded-full flex-none bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"></button>
              <button type="button" id="wb-spk" class="hidden w-12 h-12 rounded-full grid place-items-center flex-none border" aria-pressed="false"></button>
              <button type="button" id="wb-mic" aria-label="Speak" class="w-12 h-12 rounded-full grid place-items-center flex-none bg-white border border-slate-300 text-slate-700 hover:bg-slate-50">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
              <button type="submit" id="wb-send" aria-label="Send" class="w-12 h-12 rounded-full bg-wa text-white grid place-items-center flex-none hover:bg-wa-dark">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
            </form>
            <p id="wb-note" class="px-4 pb-3 -mt-1 text-xs text-amber-700 hidden"></p>
          </section>

          <section class="${MANUAL ? 'lg:col-span-12' : 'lg:col-span-7'} ${PK.cls.card} p-4 sm:p-5">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 class="font-head text-lg font-bold">Live Bills <span class="text-xs font-body text-emerald-600 align-middle" id="wb-live"></span></h2>
              <div class="flex gap-2 flex-wrap">
                <input id="wb-bsearch" data-ta="bill" autocomplete="off" class="${PK.cls.input} !h-10 max-w-[200px]" placeholder="Party / item / staff" value="${esc(ui.billsSearch)}">
                <select id="wb-bfilter" class="h-10 border border-slate-300 rounded-xl px-2 bg-white"><option value="today">Aaj / Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
              </div>
            </div>
            <div id="wb-bills" class="overflow-x-auto text-sm text-slate-400">Loading…</div>
          </section>
        </div>
      </div>`;

      const $ = (s) => root.querySelector(s);
      root.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => PK.show(b.dataset.go)));
      { const tg = root.querySelector('[data-mode-toggle]');   // v53: AI ⇄ Manual
        if (tg) tg.onclick = () => { if (PK.voice && PK.voice.stop) { try { PK.voice.stop(); } catch (e) { /* ignore */ } } PK.manual.set(!PK.manual.on()); PK.toast(PK.manual.on() ? 'Manual billing — bina AI' : 'AI billing — bolo ya likho'); PK.show('bot'); }; }
      { const stopVoice = () => { if (PK.voice && PK.voice.stop) { try { PK.voice.stop(); } catch (e) { /* ignore */ } } };   // v55: Sale | Purchase tabs + the purchase AI switch
        root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = async () => {
          if (b.dataset.tab === PK.purchase.tab()) return;
          if (b.dataset.tab === 'sale' && PK.purchase.dirty() && !(await PK.confirm({ title: 'Purchase form khula hai', html: 'Purchase form mein likha is phone par rakha rahega — wapas aane par milega.', okLabel: 'Sale par jao', danger: false }))) return;
          stopVoice(); PK.purchase.setTab(b.dataset.tab); PK.show('bot');
        }));
        const pt = root.querySelector('[data-pmode-toggle]');
        if (pt) pt.onclick = () => { stopVoice(); PK.purchase.setAi(!PK.purchase.aiOn()); PK.toast(PK.purchase.aiOn() ? 'Purchase — AI se (bolo ya likho)' : 'Purchase — Manual form'); PK.show('bot'); }; }
      if ($('#wb-wh')) { $('#wb-wh').value = ui.warehouse; $('#wb-wh').onchange = (e) => { ui.warehouse = e.target.value; drawKpis(); renderSamples(); }; }
      $('#wb-bfilter').value = ui.billsFilter;
      $('#wb-bfilter').onchange = (e) => { ui.billsFilter = e.target.value; loadBills(); };
      $('#wb-bsearch').oninput = PK.u.debounce((e) => { ui.billsSearch = e.target.value; drawBills(); }, 200);

      /* KPIs */
      let todaySale = 0, todayCount = 0;
      function drawKpis() {
        const its = scopedItems();
        const udhaar = S.parties.reduce((s, p) => s + num(p.udhaar_balance), 0);
        const low = its.filter((i) => num(i.stock) < PK.C.LOW_STOCK).length;
        const card = (bg, ic, label, value, sub, go) => `<button data-go="${go}" class="text-left rounded-2xl p-5 ${bg} border border-white hover:shadow-md transition">
            <div class="flex items-center justify-between"><span class="text-sm font-semibold text-slate-600">${label}</span><span class="w-9 h-9 rounded-xl bg-white/80 grid place-items-center">${ic}</span></div>
            <div class="font-head font-extrabold mt-3 leading-none whitespace-nowrap" style="font-size:clamp(24px,3vw,32px)">${value}</div>
            <div class="text-xs text-slate-500 mt-2 truncate">${sub}</div></button>`;
        $('#wb-kpis').innerHTML =
          card('bg-blue-50', '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2"><path d="M3 17l6-6 4 4 8-8M14 7h7v7"/></svg>', "Aaj ki Bikri / Today's Sale", rs(todaySale), `${nf(todayCount)} bill aaj`, 'reports') +
          card('bg-amber-50', '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d97706" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>', 'Baaki Udhaar / Pending', rs(udhaar), `${nf(S.parties.filter((p) => num(p.udhaar_balance) > 0).length)} parties se lena hai`, 'parties') +
          card('bg-emerald-50', '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2"><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/></svg>', 'Total Items', nf(its.length), low ? `${nf(low)} item ka stock kam hai` : (its.length ? 'Sab stock theek hai' : 'Stock mein item add kariye'), 'stock');
        root.querySelectorAll('#wb-kpis [data-go]').forEach((b) => (b.onclick = () => PK.show(b.dataset.go)));
      }

      /* Live bills */
      let invoices = [];
      const billsKey = () => `${key}|${ui.billsFilter}|${PK.u.today()}`;
      async function loadBills() {
        const days = ui.billsFilter === 'today' ? 0 : Number(ui.billsFilter) - 1;
        const [gte, lt] = PK.dateBounds(PK.u.addDays(PK.u.today(), -days), PK.u.today());
        const [g2, l2] = PK.dateBounds(PK.u.today(), PK.u.today());
        const k = billsKey();
        const [rows, t] = await Promise.all([            // both queries at the same time
          PK.db.all(() => PK.sb.from('bills').select('*').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date', { ascending: false }), 5000),
          ui.billsFilter === 'today' ? null : PK.db.run(PK.sb.from('bills').select('total_amount,invoice_no').eq('client_id', c.id).gte('sale_date', g2).lt('sale_date', l2)),
        ]);
        if (k !== billsKey()) return;                     // filter changed meanwhile
        invoices = groupInvoices(rows);
        const todayInv = invoices.filter((g) => PK.u.dayKey(g.sale_date) === PK.u.today());
        if (!t) { todaySale = todayInv.reduce((s, g) => s + g.total, 0); todayCount = todayInv.length; }
        else { todaySale = t.reduce((s, b) => s + num(b.total_amount), 0); todayCount = new Set(t.map((b) => b.invoice_no || Math.random())).size; }
        billsCache.set(k, { invoices, todaySale, todayCount, ver: cacheVer() });
        drawKpis(); drawBills();
      }

      function drawBills() {
        const el = $('#wb-bills'); if (!el) return;
        const q = ui.billsSearch.trim().toLowerCase();
        const list = invoices.filter((g) => !q || `${g.party_name} ${g.by || ''} ${g.invoice_no || ''} ${g.rows.map((r) => r.item_name).join(' ')}`.toLowerCase().includes(q));
        el.classList.remove('text-slate-400');
        if (!list.length) { el.innerHTML = `<div class="py-12 text-center text-slate-500"><div class="font-semibold">Koi bill nahi</div><div class="text-sm">Voice / Chat Billing se pehla bill banaiye.</div></div>`; return; }
        el.innerHTML = `<table class="w-full"><thead><tr class="border-b border-slate-200">
          <th class="${PK.cls.th}">Bill</th><th class="${PK.cls.th}">Party</th><th class="${PK.cls.th}">Items</th><th class="${PK.cls.th} text-right">Total</th><th class="${PK.cls.th}">Status</th><th class="${PK.cls.th}">By</th><th></th></tr></thead>
          <tbody>${list.map((g, i) => { const ps = payState(g); const [tone, label] = statusOf(g); const due = ps.status !== 'paid' && !!g.invoice_no; return `<tr class="border-b border-slate-100 align-top ${g.total > PK.C.EWAY_LIMIT && !g.ewb ? 'bg-amber-50/60' : ''}">
            <td class="${PK.cls.td} whitespace-nowrap"><div class="font-mono text-xs font-semibold">${esc(g.invoice_no || '—')}</div><div class="text-xs text-slate-500">${esc(PK.u.fmtDate(g.sale_date))}</div></td>
            <td class="${PK.cls.td} font-semibold">${esc(g.party_name)}</td>
            <td class="${PK.cls.td} text-slate-600">${g.rows.map((r) => `${esc(PK.qtyU(r))} × ${esc(r.item_name)}`).join('<br>')}</td>
            <td class="${PK.cls.td} text-right font-bold whitespace-nowrap">${g.cur === 'CNY' ? `${PK.money(g.totalFc, 'CNY')}<div class="text-[11px] font-semibold text-slate-500">${rs(g.total)}</div>` : rs(g.total)}${g.total > PK.C.EWAY_LIMIT ? `<div class="text-[11px] font-semibold ${g.ewb ? 'text-emerald-600' : 'text-amber-700'}">${g.ewb ? 'E-Way ✓' : 'E-Way due'}</div>` : ''}</td>
            <td class="${PK.cls.td}">${PK.badge(tone, label)}</td>
            <td class="${PK.cls.td} text-xs whitespace-nowrap">${esc(g.by || '—')}</td>
            <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5">
              ${due ? `<button data-collect="${i}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-700 hover:bg-emerald-100">Collect</button>` : ''}
              <button data-print="${i}" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark hover:bg-blue-100">Print</button>
              ${PK.invoice.can('edit', g) ? `<button data-bedit="${i}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200" aria-label="Edit bill">${PK.invoice.locked(g) ? '🔒 Vehicle' : 'Edit'}</button>` : ''}${PK.invoice.can('delete', g) ? `<button data-bdel="${i}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100" aria-label="Delete bill">Delete</button>` : ''}</div></td>
          </tr>`; }).join('')}</tbody></table>`;
        el.querySelectorAll('[data-print]').forEach((b) => (b.onclick = () => PK.showInvoice(list[Number(b.dataset.print)].rows)));
        el.querySelectorAll('[data-collect]').forEach((b) => (b.onclick = () => payForm(list[Number(b.dataset.collect)], () => loadBills())));
        el.querySelectorAll('[data-bedit]').forEach((b) => (b.onclick = () => editForm(list[Number(b.dataset.bedit)], () => { drawKpis(); loadBills(); })));
        el.querySelectorAll('[data-bdel]').forEach((b) => (b.onclick = () => deleteBill(list[Number(b.dataset.bdel)], () => { drawKpis(); loadBills(); })));
      }

      /* ---------------- Chat ---------------- */
      const msgsEl = $('#wb-msgs');
      let turn = null;                    // v8: bot messages of the current user turn → spoken once (one charge)
      const push = (m) => { const x = { time: now(), ...m }; chats[key].push(x); if (turn && x.from === 'bot' && x.kind !== 'typing') turn.push(x); drawMsgs(); };
      const ctx = () => ({ items: scopedItems(), parties: S.parties });
      /* v53: every message can be copied or forwarded (WhatsApp / any app) */
      const ICON_COPY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
      const ICON_FWD = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5 6 6-6 6"/><path d="M21 11H9a6 6 0 0 0-6 6v2"/></svg>';
      function msgText(m) {
        if (!m || m.kind === 'sep' || m.kind === 'typing') return '';
        if (m.kind === 'voice') return String((m.note && m.note.transcript) || '');
        if (m.kind === 'confirm' && m.data && m.data.intent === 'sale') {
          const d = m.data, pn = d.party && (d.party.match ? d.party.match.name : d.party.newName || d.party.spoken);
          const ls = (d.lines || []).filter((l) => l.item || l.spoken).map((l) => { const rr = l.item ? P().resolveRate(l, l.item) : { rate: 0 }; return `• ${nf(l.qty)} ${(l.item && l.item.unit) || l.unit || ''} ${l.item ? l.item.name : l.spoken}${rr.rate > 0 ? ` @ ${rs(rr.rate)}` : ''}`; });
          return [`${c.business_name || ''}`, pn ? `Party: ${pn}` : '', ...ls].filter(Boolean).join('\n');
        }
        if (m.kind === 'confirm' && m.data && m.data.intent === 'payment') return `Payment: ${rs(m.data.amount)}${m.data.party && m.data.party.match ? ` · ${m.data.party.match.name}` : ''}`;
        if (m.kind === 'paycard' && m.data) return `Bill ${m.data.invoice_no} · ${m.data.party} · ${rs(m.data.total)}`;
        return typeof m.text === 'string' ? m.text : '';
      }
      async function copyText(t) {
        try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* fallback below */ }
        try { const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (e) { return false; }
      }
      async function forwardText(t) {
        if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
        window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, '_blank', 'noopener');
      }
      function drawMsgs() {
        if (PK.vnote) PK.vnote.attach(msgsEl);
        msgsEl.innerHTML = chats[key].map((m, idx) => m.kind === 'sep' ? `<div class="flex justify-center"><span class="text-[11px] font-semibold text-slate-500 bg-white/90 border border-slate-200 rounded-full px-3 py-0.5 shadow-sm">${esc(m.text)}</span></div>` : `
          <div class="flex ${m.from === 'me' ? 'justify-end' : 'justify-start'}">
            <div class="max-w-[92%] rounded-2xl px-3 py-2 shadow-sm ${m.from === 'me' ? 'bg-wa text-white rounded-tr-md' : 'bg-white rounded-tl-md'}">
              ${m.kind === 'voice' && PK.vnote ? PK.vnote.html(m) : m.kind === 'confirm' ? cardHTML(m, idx) : m.kind === 'paycard' ? payCardHTML(m, idx) : m.kind === 'sharecard' ? shareCardHTML(m, idx) : m.kind === 'ba' ? PK.botActions.html(m, idx, env) : m.kind === 'typing' ? '<p class="text-sm text-slate-500 inline-flex items-center gap-1.5" aria-label="Samajh raha hoon"><span class="pk-dots"><i></i><i></i><i></i></span>Samajh raha hoon…</p>' : `<p class="text-[15px] whitespace-pre-wrap">${esc(m.text)}</p>`}
              <div class="text-[11px] ${m.from === 'me' ? 'text-blue-100' : 'text-slate-400'} flex items-center justify-end gap-1 mt-0.5">${msgText(m) ? `<button type="button" data-mc="copy" data-i="${idx}" class="pk-mc w-7 h-7 -my-1 rounded-full grid place-items-center hover:bg-black/10" aria-label="Copy message" title="Copy">${ICON_COPY}</button><button type="button" data-mc="fwd" data-i="${idx}" class="pk-mc w-7 h-7 -my-1 rounded-full grid place-items-center hover:bg-black/10" aria-label="Forward message" title="Forward / share">${ICON_FWD}</button>` : ''}<span>${esc(m.time)}</span>${m.kind === 'voice' && PK.vnote ? PK.vnote.ticks(m.note) : ''}</div>
            </div>
          </div>`).join('');
        msgsEl.scrollTop = msgsEl.scrollHeight;
        fillNextNo();
        saveChat(key);
      }
      /* v21: the bill-number box shows which number it gets if left empty */
      async function fillNextNo() {
        const boxes = [...msgsEl.querySelectorAll('[data-billno]')]; if (!boxes.length) return;
        if (!nextNoVal || Date.now() - nextNoAt > 20000) {
          nextNoAt = Date.now();
          try { const { data } = await PK.sb.rpc('pk_next_invoice', { p_client: String(c.id) }); nextNoVal = (data && data.invoice_no) || ''; } catch (e) { nextNoVal = ''; }
        }
        if (!nextNoVal) return;
        for (const b of msgsEl.querySelectorAll('[data-billno]')) {   // v57: the number is written in the box; tap = select all, type your own
          const m = chats[key][Number(b.dataset.billno)]; if (m && m.data) m.data.nextNo = nextNoVal;
          b.placeholder = 'Apne aap agla number';
          if (!b.value || b.dataset.auto) { if (document.activeElement !== b) { b.value = nextNoVal; b.dataset.auto = '1'; } }
        }
      }
      const chip = (attrs, label, tone = 'blue') => `<button type="button" ${attrs} class="text-xs font-semibold rounded-full px-2.5 py-1 border ${tone === 'blue' ? 'border-blue-200 bg-blue-50 text-wa-dark hover:bg-blue-100' : tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}">${label}</button>`;

      function partyBlock(d, idx) {
        const p = d.party;
        if (p.match && !p.changing) return `<div class="text-sm"><span class="text-slate-500">Party:</span> <b>${esc(p.match.name)}</b> ${chip(`data-act="party-change" data-i="${idx}"`, 'badlo', 'gray')}</div>`;
        if (p.newName && !p.changing) return `<div class="text-sm"><span class="text-slate-500">Party:</span> <b>${esc(p.newName)}</b> <span class="text-xs text-amber-700">(nayi — save par add hogi)</span> ${chip(`data-act="party-change" data-i="${idx}"`, 'badlo', 'gray')}</div>`;
        const cands = (p.candidates || []).slice(0, 3);
        return `<div class="rounded-xl bg-amber-50 border border-amber-200 p-2 text-sm space-y-1.5">
          <div>${p.spoken ? `Party <b>“${esc(p.spoken)}”</b> pakki nahi — chuniye:` : 'Party ka naam nahi mila — chuniye ya likhiye:'}</div>
          <div class="flex flex-wrap gap-1.5">${cands.map((cnd) => chip(`data-act="party-pick" data-i="${idx}" data-pid="${esc(cnd.party.id)}"`, `${esc(cnd.party.name)} · ${Math.round(cnd.score * 100)}%`)).join('')}
            ${p.spoken ? chip(`data-act="party-new" data-i="${idx}"`, `+ Nayi party “${esc(p.spoken)}”`, 'green') : ''}</div>
          <div class="flex gap-1.5"><div class="relative flex-1" data-ta-host><input data-party-input="${idx}" data-ta="party" autocomplete="off" class="w-full h-9 px-2 rounded-lg border border-slate-300 text-sm" placeholder="Party ka naam — likhte hi list aayegi"></div><button type="button" data-act="party-typed" data-i="${idx}" class="${PK.cls.btnSm} bg-white border border-slate-300">OK</button></div>
        </div>`;
      }
      function lineBlock(d, l, li, idx, gstOn) {
        if (l.adding) {
          const unit = l.unit || 'Piece';
          const F = l.form || {};      // v11.3: what was typed survives a redraw
          const many = d.lines.filter((x) => x.adding).length > 1;
          const lab = (t, inner, cls = '') => `<label class="block min-w-0 ${cls}"><span class="block text-[10px] font-semibold text-slate-500 leading-tight mb-0.5">${t}</span>${inner}</label>`;
          const inp = 'w-full h-9 px-2 rounded-lg border border-slate-300 bg-white min-w-0';
          const rateV = F.rate !== undefined ? F.rate : l.amount && (l.qty <= 1 || l.amountKind !== 'total') ? l.amount : l.amount ? r2(l.amount / l.qty) : '';
          const wid = String(F.wh ?? (ui.warehouse && ui.warehouse !== 'all' ? ui.warehouse : (S.warehouses[0] || {}).id) ?? ''), wn = (S.warehouses.find((w) => String(w.id) === wid) || {}).name || '';
          return `<div class="rounded-xl bg-emerald-50 border border-emerald-200 p-2 text-sm space-y-1.5" data-newitem="${idx}-${li}">
            <div class="font-semibold leading-snug">${l.extra ? '➕ Aur item — stock mein add karke bill mein jodiye' : `🆕 “${esc(l.spoken)}” stock mein nahi hai — add karna hai?`}</div>
            ${many ? '' : '<div class="text-[11px] text-slate-600 leading-snug">Check karke neeche <b>“Sab add + Save”</b> dabaiye ya <b>"Haan"</b> boliye · <b>"Na"</b> = bill se hata do</div>'}
            <div class="relative" data-ta-host>${lab('Item ka naam', `<input data-f="name" data-nl="${idx}-${li}" data-ta="item" autocomplete="off" class="${inp}" value="${esc(l.newName ?? l.spoken)}" placeholder="Item ka naam likhiye">`)}
              <div data-sugg="${idx}-${li}">${suggHTML(idx, li, l.newName ?? l.spoken)}</div></div>
            <div class="grid grid-cols-3 gap-1.5">
              ${lab('Bill qty', `<input data-f="qty" data-nq="${idx}-${li}" type="number" min="0" step="any" inputmode="decimal" class="${inp}" value="${esc(l.qty)}">`)}
              ${lab('Unit', `<select data-f="unit" class="${inp} !px-1">${[...new Set([F.unit || unit, ...PK.C.UNITS])].map((u) => `<option ${u === (F.unit || unit) ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`)}
              ${lab('Rate ₹ (optional)', `<input data-f="rate" type="number" min="0" step="any" inputmode="decimal" class="${inp}" placeholder="₹" value="${esc(rateV)}">`)}
              ${gstOn ? lab('GST', `<select data-f="gst" class="${inp} !px-1">${PK.C.GSTS.map((g) => `<option value="${g}" ${String(g) === String(F.gst ?? 18) ? 'selected' : ''}>${g}%</option>`).join('')}</select>`) : `<input type="hidden" data-f="gst" value="${esc(String(F.gst ?? 18))}">`}
              ${lab('Opening stock', `<input data-f="stock" type="number" min="0" step="any" inputmode="decimal" class="${inp}" value="${esc(F.stock ?? l.qty)}">`)}
              <div class="relative min-w-0" data-ta-host>${lab('Godown', `<input data-f="whname" data-nw="${idx}-${li}" data-ta="wh" autocomplete="off" class="${inp}" placeholder="Godown" value="${esc(F.whname ?? wn)}">`)}<input type="hidden" data-f="wh" value="${esc(wid)}"></div>
            </div>
            <div class="flex flex-wrap gap-1.5">${chip(`data-act="item-save" data-i="${idx}" data-l="${li}"`, 'Sirf ye save', 'green')}${chip(`data-act="item-cancel" data-i="${idx}" data-l="${li}"`, 'Form band', 'gray')}${l.extra ? '' : chip(`data-act="item-drop" data-i="${idx}" data-l="${li}"`, '✕ Bill se hatao', 'gray')}</div>
          </div>`;
        }
        if (!l.item || l.changing) {
          const cands = (l.candidates || []).slice(0, 4);
          return `<div class="rounded-xl bg-amber-50 border border-amber-200 p-2 text-sm space-y-1.5">
            <div><b>“${esc(l.spoken)}”</b> ${nf(l.qty)} ${esc(l.unit || '')} — ${cands.length ? 'kaunsa item?' : 'stock mein nahi mila'}</div>
            <div class="flex flex-wrap gap-1.5">${cands.map((cnd) => chip(`data-act="item-pick" data-i="${idx}" data-l="${li}" data-iid="${esc(cnd.item.id)}"`, `${esc(cnd.item.name)} · ${Math.round(cnd.score * 100)}%`)).join('')}
              ${S.warehouses.length ? chip(`data-act="item-new" data-i="${idx}" data-l="${li}"`, '+ Naya item add karo', 'green') : '<span class="text-xs text-slate-500">Naya item ke liye pehle warehouse banaiye</span>'}
              ${chip(`data-act="item-drop" data-i="${idx}" data-l="${li}"`, 'Hatao', 'gray')}</div>
          </div>`;
        }
        const it = l.item, rr = P().resolveRate(l, it);
        const taxable = r2(l.qty * rr.rate), tax = gstOn ? r2((taxable * num(it.gst_percent)) / 100) : 0;
        const canEdit = chats[key][idx] && chats[key][idx].status === 'pending';   // v38: rate can be changed before saving
        const noRate = !(rr.rate > 0);   // v40: item has no fixed rate and none was spoken → ask for it
        const rateHTML = `<input data-lrate="${idx}-${li}" type="number" min="0" step="any" inputmode="decimal" value="${noRate ? '' : esc(String(rr.rate))}" placeholder="rate?" aria-label="${esc(it.name)} ka rate" title="Rate badal sakte hain" class="w-20 h-7 px-1.5 border ${noRate ? 'border-red-500 ring-2 ring-red-200' : 'border-slate-300'} rounded-md text-sm font-semibold bg-white align-middle">`;
        const short = num(it.stock) < l.qty;
        const toggle = l.amount !== null && l.amount !== undefined && Number(l.qty) !== 1
          ? `<div class="flex flex-wrap items-center gap-1.5 mt-1 ${rr.guessed ? 'p-1.5 rounded-lg bg-blue-50' : ''}">${rr.guessed ? '<span class="text-[11px] text-wa-dark font-semibold">₹' + nf(l.amount) + ' =</span>' : ''}
              ${chip(`data-act="kind" data-k="rate" data-i="${idx}" data-l="${li}"`, `${rr.kind === 'rate' ? '● ' : ''}per ${esc(it.unit || 'unit')}`, rr.kind === 'rate' ? 'blue' : 'gray')}
              ${chip(`data-act="kind" data-k="total" data-i="${idx}" data-l="${li}"`, `${rr.kind === 'total' ? '● ' : ''}poora total`, rr.kind === 'total' ? 'blue' : 'gray')}</div>` : '';
        return `<div class="text-sm py-1 border-b border-slate-100 last:border-0">
          <div class="flex justify-between gap-2"><span><b>${nf(l.qty)} ${esc(it.unit || '')}</b> ${esc(it.name)} × ${canEdit ? `₹${rateHTML}` : rs(rr.rate)}${gstOn ? ` + ${num(it.gst_percent)}% GST` : ''}</span><b class="whitespace-nowrap">${rs(taxable + tax)}</b></div>
          <div class="text-[11px] text-slate-500">${esc(PK.whName(it.warehouse_id))} · stock ${nf(it.stock)}${l.score && l.score < 0.97 ? ` · match ${Math.round(l.score * 100)}%` : ''} ${chip(`data-act="item-change" data-i="${idx}" data-l="${li}"`, 'badlo', 'gray')} ${chip(`data-act="item-drop" data-i="${idx}" data-l="${li}" aria-label="${esc(it.name)} bill se hatao"`, '✕ hatao', 'gray')}</div>
          ${noRate ? `<div class="text-xs font-semibold text-red-600">Rate batayiye — boliye “${esc(it.name)} ${'250'}” ya box mein likhiye</div>` : ''}
          ${short ? `<div class="mt-1 rounded-lg bg-red-50 border border-red-200 p-1.5 text-xs space-y-1"><div class="font-semibold text-red-700">Stock kam hai — sirf ${nf(it.stock)} ${esc(it.unit || '')} hai, ${nf(r2(l.qty - num(it.stock)))} aur chahiye</div>
            ${canEdit ? `<div class="flex flex-wrap items-center gap-1.5"><span class="text-slate-600">Maal aaya? Stock add karo:</span><input data-restock="${idx}-${li}" type="number" min="0" step="any" inputmode="decimal" aria-label="${esc(it.name)} kitna stock add karna hai" class="w-20 h-7 px-1.5 border border-slate-300 rounded-md text-sm font-semibold bg-white" value="${esc(String(r2(l.qty - num(it.stock))))}">${chip(`data-act="stock-add" data-i="${idx}" data-l="${li}"`, '+ Stock add karo', 'green')}</div>` : ''}</div>` : ''}${toggle}</div>`;
      }
      function cardHTML(m, idx) {
        const d = m.data, gstOn = !!c.gst_enabled;
        const head = d.ai ? '<div class="text-[11px] font-bold text-violet-600 mb-1">AI se samjha</div>' : '';
        if (d.intent === 'payment') {
          const ok = !!d.party.match && d.amount > 0;
          if (m.status !== 'pending') return `<div class="text-[15px] space-y-2">${head}<div>Payment: <b>${rs(d.amount)}</b> · ${esc(d.party.match ? d.party.match.name : '')}</div>${foot(m, idx, ok)}</div>`;
          return `<div class="text-[15px] space-y-2">${head}<div class="font-semibold">💰 Payment mila</div>${partyBlock(d, idx)}
            <div class="flex flex-wrap items-center gap-1.5"><span>Amount ₹</span><input data-pamt="${idx}" type="number" min="0" step="any" inputmode="decimal" aria-label="Payment amount" class="w-32 h-10 px-2 rounded-xl border-2 border-dashed border-wa text-center font-bold bg-white" value="${esc(String(d.amount || ''))}">
              <select data-pmode="${idx}" aria-label="Payment mode" class="h-9 rounded-lg border border-slate-300 px-1 text-sm bg-white">${['cash', 'upi', 'bank', 'other'].map((x) => `<option value="${x}" ${x === (d.mode || 'cash') ? 'selected' : ''}>${x.toUpperCase()}</option>`).join('')}</select></div>
            ${d.party.match ? `<div class="text-sm text-slate-600">Udhaar abhi ${rs(d.party.match.udhaar_balance)} · payment ke baad kam ho jayega</div>` : ''}
            ${foot(m, idx, !!d.party.match)}</div>`;
        }
        const partyOk = !!(d.party.match || d.party.newName) && !d.party.changing;
        const linesOk = d.lines.length && d.lines.every((l) => l.item && !l.changing && !l.adding);
        const readyLines = d.lines.length && d.lines.every((l) => (l.item && !l.changing) || l.adding);   // v13: "Haan" also saves the new items
        const calc = linesOk ? computeLines(d, gstOn) : [];
        const total = r2(calc.reduce((s, l) => s + l.amountTotal, 0));
        const stockOk = calc.every((l) => num(l.item.stock) >= l.qty);
        return `<div class="text-[15px] space-y-2 min-w-[240px]">${head}${partyBlock(d, idx)}${d.phone ? `<div class="text-xs text-slate-500">📱 Save ke baad bill <b>${esc(d.phone)}</b> par bhejne ke liye poochhenge</div>` : ''}
          ${m.status === 'pending' && d.lines.filter((l) => l.adding && !l.extra).length > 1 ? `<div class="rounded-xl bg-emerald-100 border border-emerald-300 px-2 py-1.5 text-sm font-semibold">🆕 ${nf(d.lines.filter((l) => l.adding && !l.extra).length)} items stock mein nahi hain — check karke neeche <b>“Sab add + Save”</b> dabaiye ya "Haan" boliye.</div>` : ''}
          <div>${d.lines.map((l, li) => lineBlock(d, l, li, idx, gstOn)).join('')}</div>
          ${linesOk ? `<div class="flex justify-between font-bold border-t border-slate-200 pt-1"><span>Kul / Total</span><span>${rs(total)}</span></div>` : ''}
          ${m.status === 'pending' ? `<label class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-slate-500">Bill no.:</span>
            <input data-billno="${idx}" maxlength="30" autocomplete="off" autocapitalize="off" spellcheck="false" class="h-8 w-40 px-2 rounded-lg border border-slate-300 text-sm font-mono" value="${esc(d.billNo || d.nextNo || '')}" ${d.billNo ? '' : 'data-auto="1"'} placeholder="Apne aap agla number">
            <span class="text-slate-400">khali chhodo = apne aap</span></label>` : ''}
          <div class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-slate-500">Payment:</span>
            ${chip(`data-act="mode" data-m="full" data-i="${idx}"`, `${d.payMode === 'full' ? '● ' : ''}Poora mila`, d.payMode === 'full' ? 'green' : 'gray')}
            ${chip(`data-act="mode" data-m="udhaar" data-i="${idx}"`, `${d.payMode === 'udhaar' ? '● ' : ''}Sab udhaar`, d.payMode === 'udhaar' ? 'blue' : 'gray')}
            ${d.payMode === 'due' ? chip(`data-act="mode" data-m="due" data-i="${idx}"`, `● ${rs(d.dueAmt)} udhaar${linesOk ? ` · ${rs(Math.max(0, r2(total - num(d.dueAmt))))} mila` : ''}`, 'blue') : ''}
            ${chip(`data-act="mode" data-m="ask" data-i="${idx}"`, `${d.payMode === 'ask' || !d.payMode ? '● ' : ''}Kitna mila? (save ke baad poochho)`, d.payMode === 'ask' || !d.payMode ? 'blue' : 'gray')}
</div>
          ${d.payMode === 'full' || (d.payMode === 'due' && linesOk && total - num(d.dueAmt) > 0) ? `<div class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-slate-500">Kaise mila:</span>${[['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank'], ['cheque', 'Cheque']].map(([v, lb]) => chip(`data-act="payhint" data-m="${v}" data-i="${idx}"`, `${(d.payHint || 'cash') === v ? '● ' : ''}${lb}`, (d.payHint || 'cash') === v ? 'green' : 'gray')).join('')}</div>` : ''}
          ${total > PK.C.EWAY_LIMIT ? '<div class="text-xs text-amber-700">₹50,000 se zyada — E-Way Bill lagega.</div>' : ''}
          ${foot(m, idx, partyOk && readyLines && stockOk, d.lines.some((l) => l.adding), !partyOk ? 'Pehle upar party chuniye (ya “+ Nayi party”)' : !readyLines ? `Pehle “${esc((d.lines.find((l) => !((l.item && !l.changing) || l.adding)) || {}).spoken || 'item')}” ka item chuniye (ya “+ Naya item add karo”)` : !stockOk ? 'Stock kam hai — upar “+ Stock add karo” dabaiye (ya qty kam kariye)' : '')}</div>`;
      }
      /* Case B card: "Ramesh ne [ ____ ] diye" */
      function payCardHTML(m, idx) {
        const d = m.data;
        if (m.status === 'saving') return '<p class="text-sm text-slate-500">Saving…</p>';
        if (m.status !== 'pending') return `<p class="text-[15px]">${esc(d.result || '')}</p>`;
        return `<div class="text-[15px] space-y-2 min-w-[240px]">
          <div class="text-xs text-slate-500">Bill ${esc(d.invoice_no)} · ${rs(d.total)}</div>
          <label class="block"><b>${esc(d.party)}</b> ne <input data-payamt="${idx}" type="number" min="0" step="any" inputmode="decimal" aria-label="Amount received" class="inline-block w-32 h-10 px-2 mx-1 rounded-xl border-2 border-dashed border-wa text-center font-bold bg-white focus:outline-none focus:ring-2 focus:ring-wa/40" placeholder="${esc(String(d.total))}" value="${d.prefillAmt != null ? esc(String(d.prefillAmt)) : d.prefill ? esc(String(d.total)) : ''}"> diye</label>
          <div class="flex flex-wrap gap-1.5 items-center">${chip(`data-pfill="${idx}" data-v="${d.total}"`, `Poora ${rs(d.total)}`, 'green')}${chip(`data-pfill="${idx}" data-v="0"`, 'Kuch nahi — sab udhaar', 'gray')}
            <select data-paymode="${idx}" aria-label="Payment mode" class="h-8 rounded-lg border border-slate-300 px-1 text-xs bg-white">${[['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank']].map(([v, l]) => `<option value="${v}" ${v === (d.mode || 'cash') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <button data-paycon="${idx}" class="${PK.cls.btn} min-h-[40px] bg-wa text-white hover:bg-wa-dark">Confirm Payment</button>
          <div class="text-[11px] text-slate-500">Poora = Paid · kam = baaki udhaar mein</div></div>`;
      }
      function foot(m, idx, ok, adds, why) {
        const more = m.data && m.data.intent === 'sale' && S.warehouses.length   // v11.4: "+ Aur item" next to Haan / Nahi
          ? `<button type="button" data-act="item-more" data-i="${idx}" class="${PK.cls.btn} !px-1 min-h-[40px] text-[13px] bg-emerald-50 border-2 border-emerald-500 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap" aria-label="Aur item add karo">+ Aur item</button>` : '';
        const nNew = adds && m.data && m.data.lines ? m.data.lines.filter((l) => l.adding).length : 0;
        const pm = m.data && m.data.payMode, payTxt = pm === 'full' ? 'poora payment' : pm === 'udhaar' ? 'sab udhaar' : pm === 'due' ? `${rs(m.data.dueAmt)} udhaar` : 'payment save ke baad';
        const allBtn = m.status === 'pending' && nNew && ok ? `<button data-yes="${idx}" data-allsave class="${PK.cls.btn} flex-col !gap-0 w-full min-h-[48px] py-1.5 bg-emerald-600 text-white hover:bg-emerald-700 text-[15px] leading-tight">✅ Sab ${nf(nNew)} naye item add + bill save<span class="block text-[11px] font-normal opacity-90">(${esc(payTxt)})</span></button>` : '';
        if (m.status === 'pending') return `${allBtn}<div class="${more ? 'grid grid-cols-3' : 'flex'} gap-1.5 pt-1"><button data-yes="${idx}" ${ok ? '' : 'disabled'} class="${PK.cls.btn} ${more ? '!px-1 text-[13px]' : ''} min-h-[40px] bg-wa text-white hover:bg-wa-dark whitespace-nowrap">1 = Haan</button><button data-no="${idx}" class="${PK.cls.btn} ${more ? '!px-1 text-[13px]' : ''} min-h-[40px] bg-white border border-slate-300 whitespace-nowrap">2 = Nahi</button>${more}</div>${!ok ? `<div class="text-[11px] font-semibold text-amber-700">⚠ ${why || 'Upar ki cheezein chunne ke baad confirm hoga'}</div>` : ''}`;
        if (m.status === 'saving') return '<p class="text-sm text-slate-500">Saving…</p>';
        const undo = m.status === 'cancelled' && m.kind === 'confirm' ? ` <button type="button" data-undo="${idx}" class="${PK.cls.btnSm} ml-1 bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100">↩ Wapas lao</button>` : '';
        return `<p class="text-sm font-semibold ${m.status === 'done' ? 'text-emerald-600' : 'text-slate-500'}">${m.status === 'done' ? '✓ Confirmed' : m.status === 'failed' ? 'Save failed' : 'Cancelled'}${undo}</p>`;
      }

      msgsEl.addEventListener('click', async (e) => {
        const mc = e.target.closest('[data-mc]');
        if (mc) {
          const t = msgText(chats[key][Number(mc.dataset.i)]); if (!t) return;
          if (mc.dataset.mc === 'copy') { const ok = await copyText(t); PK.toast(ok ? 'Message copy ho gaya' : 'Copy nahi hua', ok ? 'ok' : 'warn'); }
          else forwardText(t);
          return;
        }
        const bs = e.target.closest('[data-bill-share]');
        if (bs) { const bm = chats[key][Number(bs.dataset.billShare)]; if (bm && bm.data && bm.data.bill) askShare(bm.data.bill, null); return; }
        const ba = e.target.closest('[data-ba]'); if (ba) return PK.botActions.click(ba, env);
        const pf = e.target.closest('[data-pfill]'); if (pf) { const inp = msgsEl.querySelector(`[data-payamt="${pf.dataset.pfill}"]`); if (inp) { inp.value = pf.dataset.v; inp.focus(); } return; }
        const pc = e.target.closest('[data-paycon]'); if (pc) return confirmPayCard(Number(pc.dataset.paycon));
        const un = e.target.closest('[data-undo]'); if (un) return undoCancel(Number(un.dataset.undo));
        const y = e.target.closest('[data-yes]'); if (y) return decide(Number(y.dataset.yes), true);
        const n = e.target.closest('[data-no]'); if (n) return decide(Number(n.dataset.no), false);
        const a = e.target.closest('[data-act]'); if (!a) return;
        const m = chats[key][Number(a.dataset.i)]; if (!m || m.status !== 'pending') return;
        const d = m.data, l = a.dataset.l !== undefined ? d.lines[Number(a.dataset.l)] : null;
        switch (a.dataset.act) {
          case 'party-change': d.party.changing = true; break;
          case 'party-pick': d.party.match = S.parties.find((p) => String(p.id) === a.dataset.pid) || null; d.party.newName = null; d.party.changing = false; break;
          case 'party-new': d.party.match = null; d.party.newName = d.party.spoken; d.party.changing = false; break;
          case 'party-typed': {
            const v = (msgsEl.querySelector(`[data-party-input="${a.dataset.i}"]`) || {}).value || '';
            if (!v.trim()) return;
            const mp = P().matchParty(v, S.parties);
            const exact = S.parties.find((p) => p.name.toLowerCase() === v.trim().toLowerCase());
            d.party.spoken = v.trim().replace(/\b\w/g, (ch) => ch.toUpperCase()); d.party.candidates = mp.candidates;
            if (exact) { d.party.match = exact; d.party.newName = null; d.party.changing = false; } else { d.party.match = null; d.party.newName = null; }
            break;
          }
          case 'item-change': l.changing = true; if (!l.candidates || !l.candidates.length) l.candidates = P().matchItem(l.phrase || l.spoken, ctx().items).candidates; break;
          case 'item-pick': l.item = S.items.find((i) => String(i.id) === a.dataset.iid) || null; l.changing = false; l.adding = !l.item && l.adding; l.score = 1; if (l.item && l.extra && !l.amount && num(l.item.rate) > 0) l.amount = num(l.item.rate); break;
          case 'item-more': (d.lines = d.lines || []).push({ spoken: '', newName: '', qty: 1, unit: '', item: null, adding: true, extra: true, score: 0, candidates: [] }); break;
          case 'item-new': l.adding = true; break;
          case 'share-send': return shareSend(Number(a.dataset.i));
          case 'share-last': { d.phone = d.last; const inp = msgsEl.querySelector(`[data-sharephone="${a.dataset.i}"]`); if (inp) inp.value = d.last; d.keep = !!d.partyId && d.last !== d.own; break; }
          case 'share-open': { const w = window.open('', '_blank'); const u = await pdfLink(d); if (u && w) w.location.href = u; else if (w) { w.close(); PK.toast(d.pdfErr || 'PDF link nahi bana', 'error'); } return; }
          case 'share-file': return shareFile(Number(a.dataset.i));
          case 'share-skip': m.status = 'skipped'; break;
          case 'item-cancel': l.adding = false; if (l.extra) d.lines.splice(Number(a.dataset.l), 1); break;
          case 'item-drop': { m.undo = d.lines.slice(); const [gone] = d.lines.splice(Number(a.dataset.l), 1); const nm = gone && (gone.item ? gone.item.name : gone.newName || gone.spoken);
            if (!d.lines.length) { m.status = 'cancelled'; push({ from: 'bot', text: 'Koi item nahi bacha — entry cancel. (Galti se hua ho to “↩ Wapas lao” dabaiye)' }); return; }
            if (nm) PK.toast(`“${nm}” bill se hata diya`); break; }
          case 'item-save': if (!(await saveNewItem(Number(a.dataset.i), Number(a.dataset.l)))) return; break;
          case 'stock-add': {   // v52: stock short on the bill → add the stock right here (same as Stock → "Maal aaya")
            const box = msgsEl.querySelector(`[data-restock="${a.dataset.i}-${a.dataset.l}"]`), q = num(box && box.value);
            if (!(q > 0)) { PK.toast('Kitna stock add karna hai, likhiye', 'warn'); if (box) box.focus(); return; }
            a.disabled = true;
            if (!(await addStock(Number(a.dataset.i), [[Number(a.dataset.l), q]]))) { a.disabled = false; return; }
            break;
          }
          case 'kind': l.kindOverride = a.dataset.k; break;
          case 'mode': d.payMode = ['udhaar', 'full', 'due'].includes(a.dataset.m) ? a.dataset.m : 'ask'; break;
          case 'payhint': d.payHint = ['cash', 'upi', 'bank', 'cheque'].includes(a.dataset.m) ? a.dataset.m : 'cash'; break;
          default: return;
        }
        drawMsgs();
      });

      /** v10.5: "Save & use" on a new-item form (also when the user says "haan") · true = saved */
      /** v52: bill lines whose item has less stock than the bill needs */
      const shortLines = (d) => (d.lines || []).map((l, li) => [l, li]).filter(([l]) => l.item && !l.changing && !l.adding && num(l.item.stock) < num(l.qty));
      /** v52: add stock to items on a bill · adds = [[lineIndex, qty], …] · true = all added */
      async function addStock(idx, adds) {
        const m = chats[key][idx]; if (!m || !m.data) return false;
        const done = [];
        for (const [li, q] of adds) {
          const l = m.data.lines[li]; if (!l || !l.item || !(q > 0)) continue;
          try {
            const n = await PK.db.adjust('items', l.item.id, 'stock', r2(q));
            done.push(`${l.item.name} +${nf(q)} (ab ${nf(n)} ${l.item.unit || ''})`);
          } catch (e) { push({ from: 'bot', text: `${l.item.name} ka stock add nahi hua: ${e.message || e}` }); return false; }
        }
        try { await PK.loadClientData(); } catch (e) { /* offline → next refresh */ }
        for (const l of m.data.lines) if (l.item) { const f = PK.state.items.find((i) => String(i.id) === String(l.item.id)); if (f) l.item = f; }
        if (done.length) { push({ from: 'bot', text: `✅ Stock add hua: ${done.join(', ')}.${shortLines(m.data).length ? '' : ' Ab bill check karke “Haan” boliye ya Save dabaiye.'}` }); drawKpis(); }
        drawMsgs();
        return true;
      }
      async function saveNewItem(idx, li) {
        const m = chats[key][idx], l = m && m.data.lines[li];
        const box = msgsEl.querySelector(`[data-newitem="${idx}-${li}"]`);
        if (!l || !box) return false;
        const g = (f) => box.querySelector(`[data-f="${f}"]`).value;
        { const wn = String((box.querySelector('[data-f="whname"]') || {}).value || '').trim().toLowerCase(), h = box.querySelector('[data-f="wh"]');   // v12.1: godown typed by name
          const w = S.warehouses.find((x) => String(x.name).toLowerCase() === wn) || (wn ? S.warehouses.find((x) => String(x.name).toLowerCase().startsWith(wn)) : null);
          if (w && h) h.value = String(w.id);
          if (!S.warehouses.some((x) => String(x.id) === String(h && h.value))) { PK.toast('Godown chuniye (list mein se)', 'warn'); const wi = box.querySelector('[data-f="whname"]'); if (wi) wi.focus(); return false; } }
        const row = { client_id: c.id, warehouse_id: g('wh'), name: g('name').trim(), unit: g('unit'), rate: num(g('rate')), gst_percent: num(g('gst')), stock: num(g('stock')) };
        const q = box.querySelector('[data-f="qty"]'); if (q && num(q.value) > 0) l.qty = num(q.value);
        const same = S.items.find((i) => String(i.name).trim().toLowerCase() === row.name.toLowerCase());
        if (same) { l.item = same; l.adding = false; l.score = 1; if (l.amountKind !== 'total' && num(same.rate) > 0) l.amount = l.amount ?? num(same.rate); PK.toast(`${same.name} pehle se stock mein hai — wahi use kiya`); return true; }   // v11.3: no duplicate items
        if (!row.name) { PK.toast('Item ka naam daaliye', 'warn'); const r = box.querySelector('[data-f="name"]'); if (r) r.focus(); return false; }   // v40: selling rate is optional
        try {
          const [created] = await PK.db.run(PK.sb.from('items').insert(row).select());
          await PK.loadClientData();
          l.item = PK.state.items.find((i) => String(i.id) === String(created.id)) || created; l.adding = false; l.changing = false; l.score = 1;
          if (l.amountKind !== 'total' && row.rate > 0) l.amount = l.amount ?? row.rate;
          PK.toast(`${row.name} stock mein add ho gaya`); drawKpis();
          return true;
        } catch (x) { return false; }
      }
      /** v13: a bill cancelled by mistake (tap, voice or the last item removed) comes back as it was */
      function undoCancel(idx) {
        const m = chats[key][idx];
        if (!m || m.status !== 'cancelled' || m.kind !== 'confirm') return;
        if (m.undo && (!m.data.lines || !m.data.lines.length)) m.data.lines = m.undo;
        m.undo = null;
        for (const x of chats[key]) if (x !== m && x.kind === 'confirm' && x.status === 'pending') x.status = 'cancelled';   // only one open bill at a time
        m.status = 'pending'; drawMsgs();
        push({ from: 'bot', text: 'Bill wapas aa gaya ✅ Check karke “Haan” boliye.' });
      }
      /** v11.3: stock items that look like the typed name (to avoid a duplicate) */
      function similarItems(name, max = 6) {
        const q = String(name || '').trim(), ql = q.toLowerCase();
        if (q.length < 2) return [];
        // v15: only real name matches — "deep moisturizing vaseline" → Vaseline · "vasline" → Vaseline · NOT "Eyeliner" → Vaseline
        return S.items.map((it) => ({ it, s: PK.wordMatch ? PK.wordMatch(q, it.name) : (String(it.name).toLowerCase() === ql ? 1 : 0) }))
          .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, max);
      }
      function suggHTML(idx, li, name) {
        const m = similarItems(name);
        if (!m.length) return '';
        return `<div class="mt-1 rounded-lg border border-emerald-300 bg-white shadow-sm max-h-36 overflow-y-auto overscroll-contain" role="listbox" aria-label="Pehle se stock mein">
          <div class="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-emerald-50 sticky top-0">Pehle se stock mein hai? — yahi ho to tap kariye</div>
          ${m.map((x) => `<button type="button" role="option" data-act="item-pick" data-i="${idx}" data-l="${li}" data-iid="${esc(x.it.id)}" class="w-full text-left px-2 py-1.5 border-t border-slate-100 hover:bg-emerald-50 flex justify-between gap-2">
            <span class="font-semibold min-w-0 break-words">${esc(x.it.name)}</span><span class="text-[11px] text-slate-500 text-right flex-none max-w-[55%]">${rs(x.it.rate)} / ${esc(x.it.unit || '')} · stock ${nf(x.it.stock)}</span></button>`).join('')}</div>`;
      }
      const RM_RE = /(^|[^a-z])(hata|hatao|hatado|hataiye|hatayen|hatana|remove|delete|nikal|nikalo|nikaal|nikaalo|kaat|kaato|kato|cut)([^a-z]|$)/;
      const RM_FILL = new Set('item items ko ka ki ke wala wali bill se mein me mai do de dijiye dijie karo kar kariye karna please plz bhai ji is ye yeh wo woh isko usko'.split(' '));
      const ADD_RE = /(^|[^a-z])(add|ad|jod|jodo|jodd|daal|daalo|dalo|save)([^a-z]|$)|ऐड|एड|जोड़|जोड|सेव/i;
      /** v11.1: "nahi" to a new item → take it off the bill (the rest of the bill stays) */
      function dropNew(idx) {
        const m = chats[key][idx], gone = m.data.lines.filter((l) => l.adding).map((l) => l.spoken);
        m.undo = m.data.lines.slice();
        m.data.lines = m.data.lines.filter((l) => !l.adding);
        if (!m.data.lines.length) { m.status = 'cancelled'; drawMsgs(); push({ from: 'bot', text: `Theek hai — ${gone.join(', ')} add nahi kiya. Bill cancel.` }); return; }
        drawMsgs();
        push({ from: 'bot', text: `Theek hai — “${gone.join('”, “')}” add nahi kiya, bill se hata diya. Baaki bill check karke "haan" boliye.` });
      }
      /** v10.5: goods not in stock and with no close match → open the "add new item" form straight away */
      function prepNew(d) {
        for (const x of chats[key]) if (x.kind === 'sharecard' && x.status === 'pending') x.status = 'skipped';     // a new bill → the old "bhejun?" is closed
        if (!d || d.intent !== 'sale' || !S.warehouses.length) return d;
        for (const l of d.lines) if (!l.item && !(l.candidates || []).some((x) => num(x.score) >= 0.6)) l.adding = true;   // v11.1: a weak guess (< 60%) doesn't stop the "add karna chahenge?" question
        return d;
      }
      const lineKey = (l) => (l.item ? `id:${l.item.id}` : `n:${String(l.spoken || '').toLowerCase().replace(/[^a-z0-9]/g, '')}`);

      /* ---- v10.5: after a bill — "WhatsApp par bhejun?" (written + spoken) ---- */
      const SHARE_OK = new Set('haan han haa ha ji yes ok okay theek thik is isi iss yeh ye wo number nambar no mobile phone whatsapp par pe per pr bhejo bhej bhejdo bhejna bhejiye dijiye do de dena karo kar kardo send bill hai h ka ke ki unka inka mera'.split(' '));
      const digits10 = (v) => { const d = String(v || '').replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(d) ? d : ''; };
      const sayDigits = (d) => String(d).split('').join(' ');
      const LAST = () => `pk.lastwa.${c.id}`;
      const lastNo = () => { try { return digits10(localStorage.getItem(LAST())); } catch (e) { return ''; } };
      const rememberNo = (ph) => { try { localStorage.setItem(LAST(), ph); } catch (e) { /* private mode */ } };
      /** v12.1: signed PDF link for a bill (made once, kept on the card) */
      async function pdfLink(d) {
        if (d.pdfUrl) return d.pdfUrl;
        if (!d.pdfJob) d.pdfJob = PK.api('bill-pdf', { action: 'link', invoice_no: d.bill.invoice_no, client_id: String(c.id) }).then((r) => (d.pdfUrl = r.url)).catch((e) => { d.pdfErr = e.message; d.pdfJob = null; return ''; });
        return d.pdfJob;
      }
      function askShare(bill, phone) {
        if (!bill || !bill.invoice_no) return;
        const party = S.parties.find((p) => p.name === bill.party_name) || null;
        const own = digits10(party && party.phone), ph = digits10(phone) || own;
        const m = { from: 'bot', kind: 'sharecard', status: 'pending', data: { bill, phone: ph, partyId: party ? party.id : null, own, keep: !!ph && ph !== own, last: lastNo() } };
        push(m);
        pdfLink(m.data);                           // ready before the tap → WhatsApp opens at once
      }
      function shareCardHTML(m, idx) {
        const d = m.data, b = d.bill;
        if (m.status === 'done') return `<p class="text-[15px]">✅ Bill <b class="font-mono">${esc(b.invoice_no)}</b> ${d.how === 'file' ? 'PDF file share kiya' : `PDF WhatsApp par bheja — ${esc(d.phone)}`}</p>`;
        if (m.status !== 'pending') return `<p class="text-[15px] text-slate-600">Bill ${esc(b.invoice_no)} share nahi kiya. Baad mein bill card ka <b>Share</b> dabaiye.</p>`;
        return `<div class="text-[15px] space-y-2 min-w-[240px]">
          <div class="font-semibold">📤 Bill ${esc(b.invoice_no)} WhatsApp par bhejun?</div>
          <div class="text-sm">${esc(b.party_name)} · ${rs(b.total)}</div>
          <label class="block text-sm">Mobile number
            <input data-sharephone="${idx}" type="tel" inputmode="numeric" maxlength="14" autocomplete="tel" aria-label="Mobile number" class="mt-1 w-full h-10 px-2 rounded-xl border-2 border-dashed border-wa font-bold tracking-wide bg-white" placeholder="10 digit mobile" value="${esc(d.phone || '')}"></label>
          ${d.last && d.last !== d.phone ? `<button type="button" data-act="share-last" data-i="${idx}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 text-sm">↺ Pichhla number: <b class="font-mono">${esc(d.last)}</b></button>` : ''}
          ${d.partyId && (!d.own || d.phone !== d.own) ? `<label class="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" data-sharekeep="${idx}" ${d.keep ? 'checked' : ''}> Yeh number party (${esc(b.party_name)}) mein save karein</label>` : ''}
          <button type="button" data-act="share-send" data-i="${idx}" class="${PK.cls.btn} w-full min-h-[44px] bg-emerald-600 text-white hover:bg-emerald-700">📄 WhatsApp par PDF bhejo</button>
          <div class="flex flex-wrap gap-1.5 text-sm">
            ${navigator.canShare ? `<button type="button" data-act="share-file" data-i="${idx}" class="${PK.cls.btnSm} bg-white border border-slate-300">📎 PDF file share</button>` : ''}
            <button type="button" data-act="share-open" data-i="${idx}" class="${PK.cls.btnSm} bg-white border border-slate-300">⬇ PDF dekho</button>
            <button type="button" data-act="share-skip" data-i="${idx}" class="${PK.cls.btnSm} bg-white border border-slate-300">Nahi</button></div>
          <div class="text-[11px] text-slate-500">Bol sakte hain: "haan" · "nahi" · ya number boliye</div></div>`;
      }
      /** opens WhatsApp with the bill text for that number · fromVoice: no tap → the browser may block the new window */
      async function shareSend(idx, fromVoice = false) {
        const m = chats[key][idx]; if (!m || m.kind !== 'sharecard' || m.status !== 'pending') return;
        const d = m.data, inp = msgsEl.querySelector(`[data-sharephone="${idx}"]`), kp = msgsEl.querySelector(`[data-sharekeep="${idx}"]`);
        if (inp) d.phone = digits10(inp.value) || d.phone;
        if (kp) d.keep = kp.checked;
        if (!digits10(d.phone)) {
          if (inp) inp.focus();
          push({ from: 'bot', text: 'Bill kis mobile number par bhejun? 10 digit number boliye ya likhiye.', speak: 'Bill kis mobile number par bhejun? Das ank ka number boliye ya likhiye.' });
          return;
        }
        let w = null;
        if (!d.pdfUrl && !fromVoice) { try { w = window.open('', '_blank'); } catch (e) { w = null; } }   // open now (tap), fill after the link is ready
        const pdf = await pdfLink(d);
        const text = pdf ? PK.botActions.sharePdfText(d.bill, c, pdf) : PK.botActions.shareText(d.bill, c);   // no link (offline) → old text bill
        const url = `https://wa.me/91${d.phone}?text=${encodeURIComponent(text)}`;
        try { if (w) w.location.href = url; else w = window.open(url, '_blank'); if (w) w.opener = null; } catch (e) { w = null; }
        rememberNo(d.phone); d.how = 'wa';
        if (!w) {
          if (fromVoice) push({ from: 'bot', text: `Number ${d.phone} tayaar hai — upar hara “WhatsApp par bhejo” button dabaiye.`, speak: 'Number tayaar hai. Hara button, WhatsApp par bhejo, dabaiye.' });
          else PK.toast('WhatsApp nahi khula — dobara dabaiye', 'warn');
          drawMsgs(); return;
        }
        m.status = 'done'; drawMsgs();
        if (d.keep && d.partyId && d.phone !== d.own) {
          try { await PK.db.run(PK.sb.from('parties').update({ phone: d.phone }).eq('id', d.partyId)); await PK.loadClientData(); PK.toast(`${d.bill.party_name} ka number save ho gaya`); } catch (e) { /* staff without rights — bill is still sent */ }
        }
      }

      /** v12.1: the PDF FILE itself through the phone's share sheet (WhatsApp → pick the chat) */
      async function shareFile(idx) {
        const m = chats[key][idx], d = m && m.data; if (!d) return;
        try {
          const u = await pdfLink(d); if (!u) throw new Error(d.pdfErr || 'PDF link nahi bana');
          const blob = await (await fetch(u)).blob();
          const file = new File([blob], `${d.bill.invoice_no}.pdf`, { type: 'application/pdf' });
          if (!navigator.canShare || !navigator.canShare({ files: [file] })) { window.open(u, '_blank'); return; }
          await navigator.share({ files: [file], title: `Bill ${d.bill.invoice_no}`, text: `${c.business_name} · Bill ${d.bill.invoice_no} · ${rs(d.bill.total)}` });
          m.status = 'done'; d.how = 'file'; drawMsgs();
        } catch (e) { if (e && e.name !== 'AbortError') PK.toast(e.message || 'Share nahi hua', 'error'); }
      }

      async function confirmPayCard(idx, amtOverride = null, echo = false) {
        const m = chats[key][idx]; if (!m || m.status !== 'pending') return;
        const inp = msgsEl.querySelector(`[data-payamt="${idx}"]`), raw = amtOverride !== null ? String(amtOverride) : inp ? inp.value.trim() : '';
        if (raw === '') { if (inp) inp.focus(); return PK.toast('Kitne paise mile — amount likhiye (0 = sab udhaar)', 'warn'); }
        const amt = num(raw), mode = (msgsEl.querySelector(`[data-paymode="${idx}"]`) || {}).value || 'cash';
        m.status = 'saving'; drawMsgs();
        try {
          const r = await recordInvoicePayment({ invoice_no: m.data.invoice_no, party_name: m.data.party }, amt, mode);
          m.status = 'done'; m.data.result = payResultText(m.data.party, r); drawMsgs(); await loadBills();
          if (echo) push({ from: 'bot', text: m.data.result });
          if (m.data.bill) { const due = Math.max(0, r2(num(m.data.total) - amt)); askShare({ ...m.data.bill, status: due <= 0 ? 'paid' : amt > 0 ? 'partial' : 'udhaar', due }, m.data.phone); }
        } catch (x) { m.status = 'pending'; drawMsgs(); PK.toast(x.message, 'error'); }
      }
      async function decide(idx, yes) {
        const m = chats[key][idx];
        if (!m || m.status !== 'pending') return;
        if (m.kind === 'ba') return yes ? PK.botActions.save(m, env) : PK.botActions.cancel(m, env);
        if (m.kind === 'paycard') {
          if (yes) return confirmPayCard(idx);
          m.status = 'skipped'; m.data.result = `Payment baad mein — Live Bills mein “Collect” dabaiye (bill ${m.data.invoice_no}).`; drawMsgs();
          if (m.data.bill) askShare(m.data.bill, m.data.phone);
          return;
        }
        if (m.kind === 'sharecard') {
          if (yes) return shareSend(idx, true);
          m.status = 'skipped'; drawMsgs(); return;
        }
        // v10.5: "haan" on a bill that still has a new item → add the item first, then show the bill again
        if (yes && m.kind === 'confirm' && m.data.intent === 'sale') {
          // an empty "+ Aur item" row the user didn't fill → just drop it
          const before = m.data.lines.length;
          m.data.lines = m.data.lines.filter((l) => !(l.extra && l.adding && !String(l.newName || '').trim()));
          if (!m.data.lines.length) { push({ from: 'bot', text: 'Bill mein koi item nahi hai.' }); drawMsgs(); return; }
          if (m.data.lines.length !== before) drawMsgs();          // rows renumbered → redraw (typed values are kept in l.form)
          const adds = m.data.lines.map((l, li) => (l.adding ? li : -1)).filter((li) => li >= 0);
          if (adds.length) {
            if (m.data.lines.some((l) => (!l.item && !l.adding) || l.changing)) { push({ from: 'bot', text: 'Pehle card par item chuniye (ya “+ Naya item add karo” dabaiye).' }); return; }
            if (!(m.data.party.match || m.data.party.newName) || m.data.party.changing) { push({ from: 'bot', text: 'Pehle card par party chuniye.' }); return; }
            const names = [];
            for (const li of adds) {
              const nm = m.data.lines[li].newName || m.data.lines[li].spoken;
              if (!(await saveNewItem(idx, li))) { drawMsgs(); push({ from: 'bot', text: `“${nm}” save nahi hua — card par naam, rate aur godown check kariye, phir “Haan” ya “Save & use” dabaiye.` }); return; }
              names.push(m.data.lines[li].item ? m.data.lines[li].item.name : nm);
            }
            drawMsgs(); push({ from: 'bot', text: `✅ Stock mein add: ${names.join(', ')}.${shortLines(m.data).length ? '' : ' Ab bill save ho raha hai…'}` });
          }
          if (m.data.lines.some((l) => !l.item || l.changing)) { push({ from: 'bot', text: 'Pehle card par item chuniye (ya “+ Naya item add karo” dabaiye).' }); return; }
          if (!(m.data.party.match || m.data.party.newName)) { push({ from: 'bot', text: 'Pehle card par party chuniye.' }); return; }
          { const sh = shortLines(m.data);   // v52: not enough stock → ask to add it now (2nd "Haan" adds exactly what is missing)
            if (sh.length) {
              if (!m.data.stockAsked) {
                m.data.stockAsked = true;
                push({ from: 'bot', text: `⚠ Stock kam hai: ${sh.map(([l]) => `${l.item.name} — sirf ${nf(l.item.stock)} hai, ${nf(r2(num(l.qty) - num(l.item.stock)))} aur chahiye`).join(' · ')}. Maal aaya hai to “Haan” boliye — utna stock add karke bill save ho jayega. Ya card par stock / qty badal dijiye.` });
                return;
              }
              if (!(await addStock(idx, sh.map(([l, li]) => [li, r2(num(l.qty) - num(l.item.stock))])))) return;
              if (shortLines(m.data).length) return;
            } }
          const noRate = m.data.lines.map((l, li) => [l, li]).filter(([l]) => !(P().resolveRate(l, l.item).rate > 0));   // v40: rate is optional on items → ask here
          if (noRate.length) {
            const nm = noRate.map(([l]) => l.item.name);
            push({ from: 'bot', text: `${nm.join(', ')} ka rate batayiye — boliye “${nm[0]} 250” (ya sirf “250”) ya card par rate box mein likhiye.` });
            setTimeout(() => { const b = msgsEl.querySelector(`[data-lrate="${idx}-${noRate[0][1]}"]`); if (b) b.focus(); }, 60);
            return;
          }
        }
        if (!yes) { m.undo = m.undo || null; m.status = 'cancelled'; push({ from: 'bot', text: m.kind === 'confirm' ? 'Theek hai, entry cancel kar di. Galti se hua ho to card par “↩ Wapas lao” dabaiye.' : 'Theek hai, entry cancel kar di.' }); return; }
        if (m.data.intent === 'payment' && !(num(m.data.amount) > 0)) { PK.toast('Amount likhiye', 'warn'); return; }
        const want0 = m.data && m.data.intent === 'sale' ? String(m.data.billNo || '').trim() : '';
        if (want0) {                                                    // v21: check the custom bill number before saving
          if (want0.length > 30) { push({ from: 'bot', text: 'Bill number 30 akshar tak ho sakta hai.' }); return; }
          const ex = await PK.sb.from('bills').select('invoice_no').eq('client_id', c.id).ilike('invoice_no', want0.replace(/[%_\\]/g, (ch) => `\\${ch}`)).limit(1);
          if (!ex.error && ex.data && ex.data.length) { push({ from: 'bot', text: `Bill number ${want0} pehle se hai — doosra number daaliye ya khali chhodiye.` }); return; }
        }
        m.status = 'saving'; drawMsgs();
        try {
          if (m.data.intent === 'payment') {
            const left = await commitPayment(m.data);
            m.status = 'done'; push({ from: 'bot', text: `✅ ${m.data.party.match.name} se ${rs(m.data.amount)} jama (${String(m.data.mode || 'cash').toUpperCase()}). Baaki udhaar: ${rs(left)}` });
            drawKpis(); renderSamples();
          } else {
            const gstOn = !!c.gst_enabled, calc = computeLines(m.data, gstOn);
            const want = String(m.data.billNo || '').trim();
            const r = await commitSale(m.data);
            if (r.series && r.next_no) push({ from: 'bot', text: `🔢 Bill ${r.invoice_no} — agla bill apne aap ${r.next_no} banega.` });
            if (r.renameError) push({ from: 'bot', text: `⚠ Bill ${r.invoice_no} number se save hua — ${want} nahi laga: ${r.renameError}. Live Bills → Edit se badal sakte hain.` });
            m.status = 'done';
            const bill = { invoice_no: r.invoice_no, party_name: r.party_name, total: Number(r.total), status: r.status, due: r.due, date: new Date().toISOString(),
              lines: calc.map((l) => ({ name: l.item.name, qty: l.qty, unit: l.item.unit, rate: l.rate, amount: l.amountTotal, gstPct: gstOn ? l.gstPct : 0 })) };
            PK.botActions.billCard(bill, env);
            if (r.handled) {
              push({ from: 'bot', text: r.status === 'paid' ? `✅ Poora payment mila — ${rs(r.total)} paid, udhaar 0.` : r.due !== undefined ? `✅ ${rs(r.paid_now || 0)} mila · ${rs(r.due)} udhaar mein likha (${r.party_name}).` : `✅ Poora ${rs(r.total)} udhaar mein likha (${r.party_name}).` });
              askShare(bill, m.data.phone);
            } else if (r.status !== 'udhaar') {
              push({ from: 'bot', text: 'Ab batayiye kitne paise mile: (jaise "poora payment" ya "300 udhaar")' });
              push({ from: 'bot', kind: 'paycard', status: 'pending', data: { invoice_no: r.invoice_no, party: r.party_name, total: Number(r.total), prefill: !!m.data.cash, prefillAmt: m.data.paidNow ?? null, mode: m.data.payHint || 'cash', bill, phone: m.data.phone } });
            } else askShare(bill, m.data.phone);
            drawKpis(); renderSamples();
          }
          await loadBills();
        } catch (e) { m.status = 'failed'; push({ from: 'bot', text: `❌ Save nahi hua: ${e.message || e}` }); }
      }

      /* ---- Understanding: Gemini function calling (server) → offline router + parser ---- */
      function setAiBadge(state) {
        const b = $('#wb-ai'); if (!b) return;
        if (walletEmpty && state !== 'off') state = 'wallet';
        b.textContent = state === 'ai' ? (/^Google Gemini$/.test(aiLabel) ? 'Gemini AI' : aiLabel.replace(/\s*\(.*\)$/, '')) : state === 'wallet' ? 'AI wallet khatam' : 'Offline parser';
        b.title = state === 'ai' ? `${aiLabel} samajh raha hai (server par)` : state === 'wallet' ? 'Wallet recharge hone tak offline parser' : 'GEMINI_API_KEY nahi hai — offline parser';
        b.className = `text-[11px] font-bold px-2 py-1 rounded-full ${state === 'ai' ? 'bg-violet-100 text-violet-700' : state === 'wallet' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-500'}`;
      }
      async function think(text) {
        if (!aiOff && !walletEmpty) {
          // v7: smaller request — last 4 plain messages, 160 characters each
          const history = chats[key].filter((x) => typeof x.text === 'string' && !x.kind).slice(-5, -1).map((x) => ({ from: x.from, text: String(x.text).slice(0, 160) }));
          const typing = { from: 'bot', kind: 'typing' }; chats[key].push(typing); drawMsgs();
          try {
            const r = await Promise.race([
              PK.api('ai-chat', { message: text, client_id: String(c.id), history, pending: pendingKind() }),
              new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('AI timeout'), { code: 'AI_TIMEOUT' })), 20000)),
            ]);
            setAiBadge('ai');
            if (Array.isArray(r.calls) && r.calls.length) return { calls: r.calls, ai: true };
          } catch (e) {
            if (e.code === 'WALLET_EMPTY') { walletEmpty = true; walletMsg = e.message; setAiBadge('wallet'); setNote(e.message); }
            else if (e.code === 'NO_AI' || e.code === 'AI_OFF_CLIENT' || e.status === 501) { aiOff = true; setAiBadge('off'); }
            else if (e.code === 'AI_KEY') { aiOff = true; setAiBadge('off'); setNote('Gemini key kaam nahi kar rahi — offline parser chal raha hai (Super Admin → Server check dekhiye).'); }
            else if (e.status === 400 || e.status === 403) return { calls: [{ name: 'reply', args: { text: `❌ ${e.message}` } }], ai: false };
            else setNote('AI abhi busy hai — offline parser se samjha.');
          } finally { const i = chats[key].indexOf(typing); if (i >= 0) chats[key].splice(i, 1); }
        }
        const routed = PK.botActions.route(text);
        if (routed) return { calls: [routed], ai: false };
        const pp = PK.botActions.payPhrase(text);             // "…diya, 300 udhaar" → parse the sale without the payment words
        const clean = pp && pp.match ? P().toRoman(text).toLowerCase().replace(pp.match, ' ') : text;
        return { calls: [{ name: '_parsed', res: P().parse(clean, ctx()), pay: pp }], ai: false };
      }

      /** Runs one understood action: sale / payment cards here, everything else via bot-actions.js */
      async function dispatch(call, text, ai) {
        const a = call.args || {};
        switch (call.name) {
          case 'reply': push({ from: 'bot', text: String(a.text || '') }); return;
          case 'create_sale': {
            const mode = a.payment_mode || 'unspecified';
            const res = P().fromStructured({ intent: 'sale', party_name: a.party_name, payment_mode: mode === 'udhaar' ? 'credit' : mode === 'cash' || mode === 'online' ? 'cash' : null,
              lines: (a.items || []).map((l) => ({ item: l.item_name, qty: l.qty, unit: l.unit, amount: l.rate ?? l.line_total ?? null, amount_kind: l.rate ? 'rate' : l.line_total ? 'total' : null })) }, text || '', ctx());
            res.ai = !!ai;
            if (res.intent === 'unknown') { push({ from: 'bot', text: 'Kaunsa maal aur kitna? Jaise "Ramesh ko 10 bori cement 380 ka diya".' }); return; }
            // v10.5: a product the AI left out but the sentence clearly has → keep it
            try {
              const off = P().parse(text || '', ctx());
              if (off.intent === 'sale' && off.lines.length > res.lines.length) {
                // v32: only a product the AI really left out — a known stock item, or words the AI's items don't
                // share. (Before, the word-splitter's pieces like "Charger Realme" were added → items doubled.)
                const have = new Set(res.lines.map(lineKey));
                const STOP = new Set(['ke', 'ka', 'ki', 'ko', 'aur', 'and', 'diye', 'diya', 'di', 'hai', 'iska', 'iske', 'bill', 'banaiye', 'banao', 'humne', 'maine', 'party', 'piece', 'pcs', 'box']);
                const words = (v) => String(v || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));
                const aiWords = new Set(res.lines.flatMap((x) => words(x.spoken).concat(x.item ? words(x.item.name) : [])));
                for (const l of off.lines) {
                  if (have.has(lineKey(l))) continue;
                  const w = words(l.spoken).concat(l.item ? words(l.item.name) : []);
                  if (!w.length || w.some((x) => aiWords.has(x))) continue;
                  if (l.item || l.amount) { res.lines.push(l); have.add(lineKey(l)); }
                }
              }
              // v43: the spoken price always wins. If the AI gave no price (or just copied the stock rate)
              // but the sentence says one ("chaar rupaye ke hisaab se", "10 ka", "@ 10"), take the spoken one.
              if (off.intent === 'sale') {
                const priced = off.lines.filter((l) => l.amount > 0);
                const same = (x, y) => (x.item && y.item && String(x.item.id) === String(y.item.id)) || lineKey(x) === lineKey(y);
                res.lines.forEach((l, i) => {
                  let o = priced.find((y) => same(l, y));
                  if (!o && res.lines.length === 1 && priced.length === 1) o = priced[0];
                  if (!o) return;
                  const stockRate = l.item ? num(l.item.rate) : 0;
                  const aiGave = l.amount > 0 && !(stockRate > 0 && Math.abs(l.amount - stockRate) < 0.001 && Math.abs(o.amount - stockRate) >= 0.001);
                  if (aiGave && Math.abs(l.amount - o.amount) < 0.001) return;
                  if (l.amount > 0 && !o.kindStrong) return;   // AI gave a price (or the stock rate) → only a clearly spoken price replaces it
                  Object.assign(res.lines[i], { amount: o.amount, amountKind: o.amountKind, kindStrong: o.kindStrong });
                  if (o.amountKind === 'rate') res.lines[i].kindOverride = 'rate';
                });
              }
              // v32: the AI missed the party but the sentence names it ("party Sachin Accessories ko ...")
              if ((!res.party || !res.party.spoken) && off.party && off.party.spoken) res.party = off.party;
              res.phone = a.phone || off.phone || null;
            } catch (e) { res.phone = a.phone || null; }
            prepNew(res);
            res.party.newName = null;
            res.payMode = mode === 'udhaar' ? 'udhaar' : 'ask';
            res.cash = mode === 'cash' || mode === 'online';
            res.paidNow = mode === 'partial' && a.amount_paid ? a.amount_paid : null;
            res.payHint = mode === 'online' ? 'upi' : 'cash';
            const pp = a.paid_full ? { full: true } : a.udhaar_amount !== undefined ? { due: a.udhaar_amount } : PK.botActions.payPhrase(text || '');
            if (pp) applyPay(res, pp);
            push({ from: 'bot', kind: 'confirm', status: 'pending', data: res });
            return;
          }
          case 'confirm': {
            const p = pendingIdx();
            if (p < 0) { push({ from: 'bot', text: 'Koi entry confirm ke liye pending nahi hai.' }); return; }
            await decide(p, a.yes !== false);
            return;
          }
          case 'set_payment': {
            if (!(await payStatement(a.paid_full ? { full: true } : { due: a.udhaar_amount }, text || '', a))) guide();
            return;
          }
          case 'record_payment': {
            const res = P().fromStructured({ intent: 'payment', party_name: a.party_name, amount: a.amount }, text || '', ctx());
            res.intent = 'payment'; res.ai = !!ai; res.mode = a.mode || 'cash'; res.party.newName = null;
            if (!res.party.spoken) { push({ from: 'bot', text: 'Kis party ne paise diye? Jaise "Ramesh ne 2000 jama kiye".' }); return; }
            push({ from: 'bot', kind: 'confirm', status: 'pending', data: res });
            return;
          }
          case '_parsed': {
            const res = call.res;
            if (call.pay) res.raw = text || res.raw;
            if (res.intent === 'unknown') { guide(); return; }
            // no number, no known party, no known item → not a bill, explain what to say
            if (!/\d/.test(P().toRoman(text || '')) && !res.party.match && !res.lines.some((l) => l.item)) { guide(); return; }
            if (res.intent === 'payment' && !res.amount) { push({ from: 'bot', text: 'Kitne paise mile? Amount ke saath boliye — "Ramesh ne 2000 jama kiye".' }); return; }
            res.party.newName = null;
            res.payMode = res.credit ? 'udhaar' : 'ask';   // Case A: "udhaar" spoken → credit · Case B: ask how much was paid
            if (res.intent === 'sale' && call.pay) applyPay(res, call.pay);                       // v8: "…, 300 udhaar" / "poora payment"
            prepNew(res);
            push({ from: 'bot', kind: 'confirm', status: 'pending', data: res });
            return;
          }
          default:
            if (PK.botActions.has(call.name)) { await PK.botActions.start(call, env, ai); return; }
            push({ from: 'bot', text: 'Yeh abhi nahi kar sakta 🙏 "help" likhiye.' });
        }
      }

      /* Shared context for bot-actions.js — always the shop being viewed */
      const env = {
        c, S, ui,
        msgs: () => chats[key],
        push, draw: () => drawMsgs(),
        dispatch: (call) => dispatch(call, '', false),
        prefill: (t) => { const i = $('#wb-input'); if (i) { i.value = t; fitInput(); i.focus(); } },
        refresh: async () => { await PK.loadClientData(); drawKpis(); renderSamples(); drawMsgs(); await loadBills().catch(() => {}); },
      };

      /* ---- v8: confirmations, payment sentences, guidance, speaking ---- */
      function pendingIdx() { for (let i = chats[key].length - 1; i >= 0; i--) if (chats[key][i].status === 'pending') return i; return -1; }
      function pendingKind() {
        const i = pendingIdx(); if (i < 0) return '';
        const m = chats[key][i];
        return m.kind === 'confirm' ? (m.data.intent === 'payment' ? 'payment' : 'sale') : m.kind === 'paycard' ? 'paycard' : m.kind === 'sharecard' ? 'share' : 'action';
      }
      /** "poora payment" / "300 udhaar" on a bill draft */
      function applyPay(d, pp) {
        if (!pp) return;
        if (pp.full || num(pp.due) === 0 && pp.due !== undefined && pp.due !== null) { d.payMode = 'full'; d.dueAmt = 0; }
        else if (pp.due !== undefined && pp.due !== null) { d.payMode = 'due'; d.dueAmt = num(pp.due); }
      }
      // goods from the shop's stock in the sentence? ("inhone 300 rupaye udhar kiye" has none)
      const saleLines = (text) => { try { const r = P().parse(text, ctx()); return r.intent === 'sale' ? r.lines.filter((l) => l.item).length : 0; } catch (e) { return 0; } };
      function partyFromText(text) {
        const t = ` ${P().toRoman(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ')} `;
        const byLen = [...S.parties].sort((a, b) => String(b.name).length - String(a.name).length);
        return byLen.find((p) => t.includes(` ${String(p.name).toLowerCase()} `))
          || byLen.find((p) => { const f = String(p.name).toLowerCase().split(/\s+/)[0]; return f.length >= 3 && t.includes(` ${f} `); }) || null;
      }
      /** last bill shown or made in this chat (for "inhone poora payment kiya") */
      function recentInvoice() {
        const L = chats[key];
        for (let i = L.length - 1, n = 0; i >= 0 && n < 10; i--, n++) {
          const m = L[i];
          if (m.kind === 'ba' && m.data && !m.data.gone) {
            if (m.data.name === 'bill_card' && m.data.bill) return m.data.bill.invoice_no;
            if (m.data.g && m.data.g.invoice_no) return m.data.g.invoice_no;
          }
          if (m.kind === 'paycard' && m.data.invoice_no) return m.data.invoice_no;
        }
        return null;
      }
      async function payInvoice(invNo, pp) {
        let g; try { g = await PK.invoice.load(c.id, invNo); } catch (e) { push({ from: 'bot', text: `❌ ${e.message}` }); return; }
        if (!g) { push({ from: 'bot', text: `Bill ${invNo} nahi mila.` }); return; }
        const st = payState(g);
        const baseDue = st.status === 'pending' ? g.total : st.due;
        const amt = pp.full ? baseDue : r2(baseDue - num(pp.due));
        if (amt < 0) { push({ from: 'bot', text: `Bill ${g.invoice_no} par abhi sirf ${rs(baseDue)} baaki hai — ${rs(pp.due)} udhaar nahi ho sakta.` }); return; }
        if (amt === 0 && st.status !== 'pending') { push({ from: 'bot', text: pp.full ? `Bill ${g.invoice_no} pehle se poora paid hai ✓` : `Bill ${g.invoice_no} par pehle se ${rs(baseDue)} udhaar hai — kuch badla nahi.` }); return; }
        try {
          const r = await recordInvoicePayment(g, amt, 'cash');
          push({ from: 'bot', text: `${pp.full ? '✅ Poora payment mila' : `✅ ${rs(pp.due)} udhaar likha`} · bill ${g.invoice_no}\n${payResultText(g.party_name, r)}` });
          drawKpis(); await loadBills();
        } catch (e) { push({ from: 'bot', text: `❌ Payment save nahi hua: ${e.message || e}` }); }
      }
      /** A payment / udhaar sentence → pending draft, "kitne mile" card, last bill or the named party. true = handled */
      async function payStatement(pp, text, a = {}) {
        const pi = pendingIdx(), m0 = pi >= 0 ? chats[key][pi] : null;
        const named = a.party_name ? (P().matchParty(a.party_name, S.parties).match || null) : partyFromText(text);
        const pendParty = m0 ? (m0.kind === 'paycard' ? m0.data.party : m0.data.party && m0.data.party.match ? m0.data.party.match.name : m0.data.party && m0.data.party.newName) : null;
        const m = m0 && (!named || !pendParty || named.name === pendParty) ? m0 : null;     // another party named → not about the waiting card
        if (m && m.kind === 'confirm' && m.data.intent === 'sale') {
          applyPay(m.data, pp); drawMsgs();
          if (/\b(haan|han|haa|save|sev|confirm|kar do|bana do)\b/.test(P().toRoman(text).toLowerCase())) { await decide(pi, true); return true; }
          push({ from: 'bot', text: m.data.payMode === 'full' ? 'Theek hai — poora payment mila (udhaar 0). Save karun? "haan" boliye.' : `Theek hai — ${rs(m.data.dueAmt)} udhaar, baaki paid. Save karun? "haan" boliye.` });
          return true;
        }
        if (m && m.kind === 'paycard') {
          const tot = num(m.data.total);
          await confirmPayCard(pi, pp.full ? tot : Math.max(0, r2(tot - num(pp.due))), true);     // result shown (and spoken) at the bottom too
          return true;
        }
        let inv = null;
        if (a.invoice_no) { const f = await PK.invoice.find(c.id, a.invoice_no).catch(() => ({})); inv = f.invoice_no || null; }
        const party = named;
        const recent = inv || recentInvoice();
        let recentParty = null;
        if (recent && party && !inv) { const g = await PK.invoice.load(c.id, recent).catch(() => null); recentParty = g && g.party_name; }
        if (recent && (!party || inv || recentParty === party.name)) { await payInvoice(recent, pp); return true; }
        if (party) {
          if (pp.full) {
            if (!(num(party.udhaar_balance) > 0)) { push({ from: 'bot', text: `${party.name} ka koi udhaar baaki nahi hai ✓` }); return true; }
            await dispatch({ name: 'record_payment', args: { party_name: party.name, amount: num(party.udhaar_balance) } }, text, false);
          } else await PK.botActions.start({ name: 'add_udhaar', args: { party_name: party.name, amount: num(pp.due) } }, env, false);
          return true;
        }
        return false;
      }
      /** Polite help instead of a dead error (also spoken when AI Speaking is ON) */
      function guide() {
        if (!S.items.length) {
          push({ from: 'bot', text: 'Pehle godown aur item banaiye — jaise "naya godown Main banao", phir "naya item cement 100 bori 380 rate". "help" likhiye poori list ke liye.',
            speak: 'Pehle godown aur item banaiye. Boliye: naya godown Main banao. Phir boliye: naya item cement, sau bori, teen sau assi rate.' });
          return;
        }
        push({ from: 'bot', text: 'Maaf kijiye, main samajh nahi paaya 🙏 Aise boliye:\n• Bill: "Ramesh ko 10 bori cement 380 ka diya"\n• Payment: "Ramesh ne 500 jama kiye" · "poora payment ho gaya" · "300 udhaar"\n• Udhaar: "Ramesh ka udhaar kitna hai"\n• Bill dhundo: "GT-0012 dikhao"\n• Stock: "cement ka stock"\n"help" likhiye poori list ke liye.',
          speak: 'Maaf kijiye, main samajh nahi paaya. Bill banane ke liye aise boliye: Ramesh ko das bori cement, teen sau assi ka diya. Udhaar dekhne ke liye boliye: Ramesh ka udhaar kitna hai. Ya bill number boliye, jaise bill baarah dikhao.' });
      }
      function speechFor(m) {
        if (m.speak) return m.speak;
        if (m.kind === 'ba') return PK.botActions.speech(m, env);
        if (m.kind === 'confirm') {
          const d = m.data;
          if (d.intent === 'payment') return `${d.party.match ? d.party.match.name : 'Party'} se ${nf(num(d.amount))} rupaye ka payment. Save karne ke liye haan boliye.`;
          const linesOk = d.lines.length && d.lines.every((l) => l.item && !l.changing && !l.adding);
          const pn = d.party.match ? d.party.match.name : d.party.newName || '';
          const fresh = d.lines.filter((l) => l.adding && !l.extra).map((l) => l.spoken);
          if (fresh.length) return `${fresh.join(' aur ')} stock mein nahi hai. Haan boliye to item add karke bill save kar dunga. Na boliye to bill se hata dunga.`;
          const pick = d.lines.filter((l) => !l.item || l.changing).map((l) => l.spoken);
          if (pick.length) return `${pick.join(' aur ')} ke liye card par item chuniye, ya naya item add kariye.`;
          if (!linesOk || !pn) return 'Bill ke liye party chunni hai. Card dekhiye.';
          const nr = d.lines.filter((l) => !(P().resolveRate(l, l.item).rate > 0)).map((l) => l.item.name);
          if (nr.length) return `${nr.join(' aur ')} ka rate boliye.`;
          const tot = r2(computeLines(d, !!c.gst_enabled).reduce((x, l) => x + l.amountTotal, 0));
          const pay = d.payMode === 'full' ? ' Poora payment mila.' : d.payMode === 'due' ? ` ${nf(num(d.dueAmt))} rupaye udhaar.` : d.payMode === 'udhaar' ? ' Sab udhaar.' : '';
          return `Bill tayaar hai: ${pn}, kul ${nf(tot)} rupaye.${pay} Save karne ke liye haan boliye.`;
        }
        if (m.kind === 'paycard') return '';
        if (m.kind === 'sharecard') {
          if (m.status !== 'pending') return '';
          const d = m.data;
          return d.phone ? `Kya yeh bill ${d.bill.party_name} ko mobile number ${sayDigits(d.phone)} par WhatsApp se bhejun? Haan ya nahi boliye.`
            : `Kya yeh bill ${d.bill.party_name} ko WhatsApp par bhejun? Mobile number boliye ya likhiye, ya nahi boliye.`;
        }
        return typeof m.text === 'string' ? m.text : '';
      }
      function flushTurn() {
        const msgs = turn || []; turn = null;
        if (!PK.voice || !PK.voice.on() || !msgs.length) return;
        const text = msgs.map(speechFor).filter(Boolean).join(' ');
        if (text) PK.voice.say(text);
      }

      async function send(text, opt = {}) {
        text = String(text || '').trim();
        if (!text) return;
        $('#wb-input').value = ''; fitInput();
        if (PK.voice) PK.voice.stop();
        if (!opt.voice) push({ from: 'me', text });           // v10: from a voice note → the bubble already shows the words
        turn = [];
        try { await handle(text); } finally { flushTurn(); }
      }
      const RATE_FILL = new Set('hisaab hisab hisaap se rate ret rait bhav bhaav daam dam price rs rupaye rupay rupees rupee rupya rupiya ka ki ke wala wali vala vali per hai h lagao laga lagado lagaiye rakho rakh do de dijiye karo kar kardo please ji bhai ek har piece unit'.split(' '));
      async function fillRate(text) {
        const pi = pendingIdx(), pm = pi >= 0 ? chats[key][pi] : null;
        if (!pm || pm.kind !== 'confirm' || pm.data.intent !== 'sale' || pm.status !== 'pending') return false;
        const lines = pm.data.lines, rt = P().toRoman(text).toLowerCase().replace(/₹/g, ' ').replace(/(\d),(\d)/g, '$1$2');
        const nums = (rt.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0);
        if (!nums.length) return false;
        const words = rt.replace(/\d+(?:\.\d+)?/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w && !RATE_FILL.has(w));
        const hasRateWord = /(^|[^a-z])(rate|ret|rait|bhav|bhaav|daam|price|hisaab|hisab|hisaap)([^a-z]|$)/.test(rt) || /\d\s*(rs|rupaye|rupay|rupees|rupiya)?\s*(ka|ki|ke|wala|wali)\b/.test(rt);
        const missing = lines.map((l, li) => li).filter((li) => lines[li].item && !(P().resolveRate(lines[li], lines[li].item).rate > 0));
        const setRate = (li, v) => { lines[li].amount = v; lines[li].kindOverride = 'rate'; };
        let done = [];
        if (words.length) {                      // an item name was said → that line (only with one number)
          if (nums.length !== 1 || !(missing.length || hasRateWord)) return false;
          const rest = words.join(' ');
          let best = -1, bs = 0;
          lines.forEach((l, li) => { if (!l.item) return; const nm = String(l.item.name).toLowerCase();
            const sc = Math.max(P().itemScore(rest, nm) || 0, rest.length >= 3 && nm.includes(rest) ? 0.9 : 0); if (sc > bs) { bs = sc; best = li; } });
          if (best < 0 || bs < 0.6) return false;
          setRate(best, nums[0]); done = [best];
        } else {
          if (!missing.length && lines.filter((l) => l.item).length === 1 && nums.length === 1 && hasRateWord) {   // change the only line's rate: "8 rupaye ke hisaab se"
            const li = lines.findIndex((l) => l.item); setRate(li, nums[0]); done = [li];
          } else {
            if (!missing.length || nums.length > missing.length) return false;
            nums.forEach((v, k) => setRate(missing[k], v)); done = missing.slice(0, nums.length);
          }
        }
        drawMsgs();
        const left = lines.filter((l) => l.item && !(P().resolveRate(l, l.item).rate > 0)).map((l) => l.item.name);
        push({ from: 'bot', text: `✅ Rate laga diya: ${done.map((li) => `${lines[li].item.name} ${rs(lines[li].amount)}`).join(', ')}.${left.length ? ` Ab ${left.join(', ')} ka rate batayiye.` : ' Bill check karke “Haan” boliye.'}` });
        return true;
      }
      async function handle(text) {
        const A = PK.botActions, yn = A.yesNo(text), pp = A.payPhrase(text);
        // v10.5: "bill WhatsApp par bhejun?" waiting and a mobile number said → send to that number
        { const pi = pendingIdx(), pm = pi >= 0 ? chats[key][pi] : null;
          if (pm && pm.kind === 'sharecard') {
            const ph = P().findPhone(text);
            const only = ph && ph.rest.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).every((w) => SHARE_OK.has(w));
            if (only) { pm.data.phone = ph.phone; pm.data.keep = !!pm.data.partyId && ph.phone !== pm.data.own; drawMsgs(); await shareSend(pi, true); return; }
            if (!yn) { pm.status = 'skipped'; drawMsgs(); }          // user moved on to something else → don't ask again
          } }
        // v13: "compact hata do" / "foundation remove karo" → that line comes off the open bill
        { const pi = pendingIdx(), pm = pi >= 0 ? chats[key][pi] : null, rt = P().toRoman(text).toLowerCase();
          if (pm && pm.kind === 'confirm' && pm.data.intent === 'sale' && RM_RE.test(rt) && !/\d/.test(rt)) {
            const rest = rt.replace(RM_RE, ' ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !RM_FILL.has(w)).join(' ');
            let best = -1, bs = 0;
            pm.data.lines.forEach((l, li) => {
              const nm = String(l.item ? l.item.name : l.newName || l.spoken || '').toLowerCase();
              const sc = rest.length >= 2 ? Math.max(P().itemScore(rest, nm) || 0, nm.startsWith(rest) || (rest.length >= 3 && nm.includes(rest)) ? 0.9 : 0) : 0;
              if (sc > bs) { bs = sc; best = li; }
            });
            if (best >= 0 && bs >= 0.6) {
              pm.undo = pm.data.lines.slice();
              const [gone] = pm.data.lines.splice(best, 1), nm = gone.item ? gone.item.name : gone.newName || gone.spoken;
              if (!pm.data.lines.length) { pm.status = 'cancelled'; drawMsgs(); push({ from: 'bot', text: `“${nm}” hata diya — ab koi item nahi bacha, entry cancel. (“↩ Wapas lao” se wapas)` }); return; }
              drawMsgs(); push({ from: 'bot', text: `✅ “${nm}” bill se hata diya. Baaki bill check karke “Haan” boliye.` }); return;
            }
            if (!rest) { push({ from: 'bot', text: 'Kaunsa item hatana hai? Item ka naam boliye (jaise “compact hata do”) ya card par ✕ dabaiye.' }); return; }
          } }
        // v40: the bill waits for a rate → "250" / "rate 250" / "cement 250 ka" fills it (text or voice)
        if (await fillRate(text)) return;
        // "inhone payment poora kiya" / "300 udhaar hai" (no goods in the sentence)
        if (pp && !saleLines(text) && await payStatement(pp, text)) return;
        // v11.1: a new item waits on the bill → "add kar diya" / "item add karo" / "haan" adds it · "nahi" takes it off the bill
        { const pi = pendingIdx(), pm = pi >= 0 ? chats[key][pi] : null;
          if (pm && pm.kind === 'confirm' && pm.data.intent === 'sale' && pm.data.lines.some((l) => l.adding)) {
            if (yn === 'yes' || (ADD_RE.test(text) && !saleLines(text))) { await decide(pi, true); return; }
            if (yn === 'no') { dropNew(pi); return; }
          } }
        // v52: bill waits on stock → "stock add karo" / "maal aa gaya" adds exactly what is missing, then saves
        { const pi = pendingIdx(), pm = pi >= 0 ? chats[key][pi] : null;
          if (pm && pm.kind === 'confirm' && pm.data.intent === 'sale' && shortLines(pm.data).length && !saleLines(text)
            && /stock\s*(add|ad|daal|dal|badha|bhar|jod)|(add|daal|dal|badha|jod)\w*(\s+\w+)?\s+stock|maal\s*(aa|aaya|aya|aagaya|aa\s*gaya)|स्टॉक/i.test(P().toRoman(text))) {
            pm.data.stockAsked = true; await decide(pi, true); return;
          } }
        // "haan" / "haan save karo" / "kar do" / "theek hai" … · "nahi" / "mat karo" / "rehne do" …
        if (yn) {
          const p = pendingIdx();
          if (p >= 0) await decide(p, yn === 'yes');
          else push({ from: 'bot', text: yn === 'yes' ? 'Koi entry confirm ke liye pending nahi hai.' : 'Koi entry pending nahi hai.' });
          return;
        }
        // v67: clear short commands (bill 12 dikhao · last bill · udhaar / stock check · help) are done here — ₹0, no AI call
        const fast = !aiOff && !walletEmpty && PK.botActions.fastRoute ? PK.botActions.fastRoute(text) : null;
        const r = fast ? { calls: [fast], ai: false } : await think(text);
        // v50: a command understood WITHOUT AI is charged the shop's fixed command rate too (server decides; never blocks)
        if (!r.ai && r.calls.some((x) => x.name !== 'reply' && !(x.name === '_parsed' && (!x.res || x.res.intent === 'unknown')))) {
          PK.api('ai-chat', { action: 'charge_command', message: text, client_id: String(c.id) }).catch(() => {});
        }
        for (const call of r.calls) await dispatch(call, text, r.ai);
      }

      function samples() {
        const it = scopedItems(), p = S.parties, out = [];
        const pn = (i) => String(p[i % p.length].name).split(' ')[0];
        if (it.length && p.length) {
          out.push(`${pn(0)} ko 10 ${it[0].unit || 'piece'} ${it[0].name} ${num(it[0].rate) || 100} ka diya`);
          if (it[1]) out.push(`aaj ${pn(1)} ko 2 ${it[1].unit || ''} ${it[1].name} aur 1 ${it[0].unit || ''} ${it[0].name} cash`);
          out.push(`${pn(0)} ne 500 jama kiye`);
        }
        if (it.length) out.push(`${it[0].name} ka stock kitna hai`);
        if (p.length) out.push(`${pn(0)} ka udhaar kitna hai`);
        if (!S.warehouses.length) out.push('naya godown Main Godown banao');
        else if (!it.length) out.push('naya item cement 100 bori 380 rate');
        if (!p.length) out.push('nayi party Sharma Traders 9876543210');
        out.push('help');
        return out;
      }
      function renderSamples() {
        const s = samples(), box = $('#wb-samples');
        box.classList.toggle('hidden', !s.length);
        box.innerHTML = s.map((x) => `<button type="button" class="flex-none text-xs bg-slate-50 border border-slate-200 text-slate-600 rounded-full px-3 py-1.5 hover:bg-blue-50 hover:text-wa-dark whitespace-nowrap">${esc(x)}</button>`).join('');
        box.querySelectorAll('button').forEach((b) => (b.onclick = () => send(b.textContent)));
      }
      /* ---- Typing box: grows with the text · Enter = send · Shift+Enter = new line ---- */
      const inputEl = $('#wb-input'), formEl = $('#wb-form');
      function fitInput() { if (!inputEl) return; inputEl.style.height = 'auto'; inputEl.style.height = `${Math.min(Math.max(inputEl.scrollHeight, 48), 144)}px`; }
      inputEl.addEventListener('input', fitInput);
      if (window.innerWidth && window.innerWidth < 640) inputEl.placeholder = window.innerWidth < 420 ? 'Likho…' : 'Bolo ya likho…';     // short on phones (one line)
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (formEl.requestSubmit) formEl.requestSubmit(); else formEl.dispatchEvent(new Event('submit', { cancelable: true })); }
      });
      formEl.onsubmit = (e) => { e.preventDefault(); if (mode !== 'idle') return; setNote(''); send(inputEl.value); };
      const onEdit = (e) => {
        const t = e.target;
        if (t.dataset.baF !== undefined) return PK.botActions.input(t, env);
        if (t.dataset.nl !== undefined) {   // v11.3: new-item name → matching stock items drop down
          const [mi, li] = t.dataset.nl.split('-').map(Number), l = chats[key][mi] && chats[key][mi].data.lines[li];
          if (l) l.newName = t.value;
          const box = msgsEl.querySelector(`[data-sugg="${t.dataset.nl}"]`); if (box) box.innerHTML = '';   // v12.1: the type-ahead list takes over
        }
        { const box = t.dataset.f && t.closest('[data-newitem]');
          if (box) { const [mi, li] = box.dataset.newitem.split('-').map(Number), l = chats[key][mi] && chats[key][mi].data.lines[li]; if (l) (l.form = l.form || {})[t.dataset.f] = t.value; } }
        if (t.dataset.nq !== undefined) { const [mi, li] = t.dataset.nq.split('-').map(Number), l = chats[key][mi] && chats[key][mi].data.lines[li]; if (l && num(t.value) > 0) l.qty = num(t.value); }
        if (t.dataset.sharephone !== undefined) { const m = chats[key][Number(t.dataset.sharephone)]; if (m && m.data) m.data.phone = String(t.value).replace(/[^\d+]/g, ''); }
        if (t.dataset.sharekeep !== undefined) { const m = chats[key][Number(t.dataset.sharekeep)]; if (m && m.data) m.data.keep = t.checked; }
        if (t.dataset.pamt !== undefined) { const m = chats[key][Number(t.dataset.pamt)]; if (m && m.data) m.data.amount = num(t.value); }
        if (t.dataset.pmode !== undefined) { const m = chats[key][Number(t.dataset.pmode)]; if (m && m.data) m.data.mode = t.value; }
      };
      msgsEl.addEventListener('input', onEdit);
      msgsEl.addEventListener('input', (e) => {   // v21: custom bill number on the card
        const t = e.target.closest('[data-billno]'); if (!t) return;
        const m = chats[key][Number(t.dataset.billno)]; if (!m || !m.data) return;
        const v = t.value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 30);   // v22.1: any format the shop writes
        if (v !== t.value) { const p = t.selectionStart; t.value = v; try { t.setSelectionRange(p, p); } catch (x) { /* */ } }
        delete t.dataset.auto;
        m.data.billNo = v === m.data.nextNo ? '' : v;   // the shown automatic number is not a custom one
      });
      msgsEl.addEventListener('focusin', (e) => { const t = e.target.closest && e.target.closest('[data-billno]'); if (t && t.value) setTimeout(() => { try { t.select(); } catch (x) { /* */ } }, 0); });
      // v12.1: Marg-style list picks
      msgsEl.addEventListener('pk-pick', (e) => {
        const t = e.target, d0 = e.detail || {};
        if (t.dataset.partyInput !== undefined) {
          const m = chats[key][Number(t.dataset.partyInput)], p = S.parties.find((x) => String(x.id) === String(d0.id));
          if (m && p) { m.data.party.match = p; m.data.party.newName = null; m.data.party.changing = false; drawMsgs(); }
        } else if (t.dataset.nl !== undefined) {
          const [mi, li] = t.dataset.nl.split('-').map(Number), m = chats[key][mi], l = m && m.data.lines[li], it = S.items.find((x) => String(x.id) === String(d0.id));
          if (l && it) { l.item = it; l.adding = false; l.changing = false; l.score = 1; if (l.extra && !l.amount && num(it.rate) > 0) l.amount = num(it.rate); drawMsgs(); }
        } else if (t.dataset.nw !== undefined) {
          const [mi, li] = t.dataset.nw.split('-').map(Number), l = chats[key][mi] && chats[key][mi].data.lines[li];
          const h = t.parentElement.querySelector('[data-f="wh"]'); if (h) h.value = String(d0.id);
          if (l) { l.form = l.form || {}; l.form.wh = String(d0.id); l.form.whname = d0.name; }
        }
      });
      msgsEl.addEventListener('change', onEdit);
      msgsEl.addEventListener('change', (e) => {   // v38: rate typed on the bill card → that line uses it
        const t = e.target.closest('[data-lrate]'); if (!t) return;
        const [mi, li] = t.dataset.lrate.split('-').map(Number), m = chats[key][mi], l = m && m.data.lines[li];
        if (!l || m.status !== 'pending') return;
        const v = num(t.value);
        if (!(v >= 0) || t.value === '') { drawMsgs(); return; }
        l.amount = v; l.kindOverride = 'rate'; drawMsgs();
      });
      msgsEl.addEventListener('keydown', (e) => { const t = e.target.closest('[data-lrate]'); if (t && e.key === 'Enter') { e.preventDefault(); t.blur(); } });

      /* ---- Voice: Gemini-style bar ----
         Mic → recording bar: live waveform · timer · ✕ Cancel · ■ Stop · ↑ Send
         ■ Stop  → audio → /api/transcribe (Gemini, server key) → the text is written INTO the typing box
                   (NOT sent) → check / edit / delete → Send. Misheard audio never reaches the AI wallet.
         ↑ Send  → same, but sent straight away.     ✕ / Esc → thrown away (nothing goes to the server).
         No demo / fake text: errors are shown as they are. */
      const MAX_REC_MS = 45000;
      const MIME_PREF = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const BARS = 36;
      const rAF = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : (f) => setTimeout(() => f(Date.now()), 70);
      const cAF = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : clearTimeout;
      let draft = null, mode = 'idle', recorder = null, stream = null, chunks = [], recStart = 0, recCancel = false, sendAfter = false, stopT = null, job = 0;
      let recPausedAt = 0, recPausedMs = 0;   // v53: pause / resume
      let actx = null, analyser = null, raf = 0, levels = [], bars = [], levHist = [];
      const micBtn = $('#wb-mic'), recEl = $('#wb-listen');
      function setNote(t, tone = 'warn') {
        const n = $('#wb-note'); if (!n) return;
        n.textContent = t;
        n.className = `px-4 pb-3 -mt-1 text-xs ${tone === 'error' ? 'text-red-700 font-semibold' : tone === 'info' ? 'text-emerald-700 font-semibold' : 'text-amber-700'} ${t ? '' : 'hidden'}`;
        n.setAttribute('role', tone === 'error' ? 'alert' : 'status');
      }
      const voiceError = (t) => setNote(`🎤 ${t}`, 'error');
      const ICON_X = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
      const ICON_UP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
      const ICON_STOP = '<svg width="14" height="14" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/></svg>';
      const ICON_PAUSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.5"/><rect x="14" y="4" width="4" height="16" rx="1.5"/></svg>';
      const ICON_REC = '<svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#ef4444"/></svg>';
      const ICON_PLAY = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>';
      const ICON_SEND2 = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z"/></svg>';
      /* v53: WhatsApp-style recording bar */
      function drawRecBar() {
        const canPause = !!(recorder && typeof recorder.pause === 'function'), paused = !!recPausedAt;
        recEl.innerHTML = `<div class="p-3"><div class="rounded-2xl bg-slate-100 border border-slate-200 px-3 pt-2.5 pb-2.5 space-y-2.5">
            <div class="flex items-center gap-3">
              <span class="w-2.5 h-2.5 rounded-full flex-none ${paused ? 'bg-slate-400' : 'bg-red-500 listening'}" aria-hidden="true"></span>
              <span data-rtime class="text-lg font-semibold tabular-nums text-slate-700 w-14 flex-none">${fmtRec(recElapsed())}</span>
              <div data-wave class="flex-1 h-9 flex items-center justify-end gap-[3px] overflow-hidden ${paused ? 'opacity-40' : ''}" aria-hidden="true">${'<span class="pk-bar"></span>'.repeat(BARS)}</div>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" data-rc="cancel" class="w-12 h-12 rounded-full grid place-items-center flex-none bg-red-50 text-red-600 border border-red-200 hover:bg-red-100" aria-label="Recording delete kariye" title="Delete (Esc)">${ICON_BIN}</button>
              ${canPause ? `<button type="button" data-rc="${paused ? 'resume' : 'pause'}" class="flex-1 h-12 rounded-full bg-white border border-slate-300 font-semibold text-slate-700 flex items-center justify-center gap-2 hover:bg-slate-50" aria-label="${paused ? 'Recording dobara shuru' : 'Recording pause'}">${paused ? `${ICON_REC} Resume` : `${ICON_PAUSE} Pause`}</button>` : '<span class="flex-1"></span>'}
              ${paused || !canPause ? `<button type="button" data-rc="stop" class="h-12 px-3 rounded-full bg-white border border-slate-300 text-slate-700 font-semibold flex items-center gap-1.5 flex-none hover:bg-slate-50" aria-label="Rok kar suniye, phir bhejiye" title="Pehle suniye">${ICON_PLAY} Suno</button>` : ''}
              <button type="button" data-rc="send" class="w-12 h-12 rounded-full grid place-items-center flex-none bg-wa text-white hover:bg-wa-dark" aria-label="Bhejiye" title="Bhejo">${ICON_SEND2}</button>
            </div>
          </div>
          <p class="text-[11px] text-slate-500 text-center mt-1">${paused ? 'Pause hai — <b>Resume</b> se aage boliye · <b>Suno</b> = pehle suniye · <b>➤</b> bhejo' : 'Boliye… <b>🗑</b> delete · <b>Pause</b> · <b>➤</b> seedha bhejo'}</p></div>`;
        bars = [...recEl.querySelectorAll('.pk-bar')];
        for (let i = 0; i < bars.length; i++) bars[i].style.height = `${Math.round(5 + (levels[i] || 0.06) * 28)}px`;
      }
      const fmtRec = (ms) => { const sec = Math.floor(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
      const recElapsed = () => Math.max(0, Date.now() - recStart - recPausedMs - (recPausedAt ? Date.now() - recPausedAt : 0));
      function pauseRec() {
        if (!recorder || recorder.state !== 'recording' || typeof recorder.pause !== 'function') return;
        try { recorder.pause(); } catch (e) { return; }
        recPausedAt = Date.now(); clearTimeout(stopT); stopT = null; drawRecBar();
      }
      function resumeRec() {
        if (!recorder || recorder.state !== 'paused') return;
        try { recorder.resume(); } catch (e) { return; }
        recPausedMs += Date.now() - recPausedAt; recPausedAt = 0;
        stopT = setTimeout(() => stopRec(false, false), Math.max(1000, MAX_REC_MS - recElapsed()));
        drawRecBar();
      }
      function setMode(m) {
        mode = m;
        formEl.classList.toggle('hidden', m !== 'idle');
        recEl.classList.toggle('hidden', m === 'idle');
        micBtn.setAttribute('aria-pressed', String(m === 'rec'));
        if (m === 'rec') drawRecBar();
        else if (m === 'draft') drawDraft();
        else if (m === 'busy') recEl.innerHTML = `<div class="p-3"><div class="flex items-center gap-2 h-12 rounded-full bg-slate-100 border border-slate-200 pl-4 pr-1">
            <span class="w-4 h-4 rounded-full border-2 border-wa border-t-transparent animate-spin flex-none"></span>
            <span class="flex-1 text-sm font-semibold text-slate-700 truncate">Text bana raha hoon… phir bhej dunga</span>
            <button type="button" data-rc="abort" class="h-10 px-3 rounded-full text-sm font-semibold text-slate-600 hover:bg-white">Cancel</button></div></div>`;
        else if (m === 'starting') recEl.innerHTML = '<div class="p-3"><div class="h-12 rounded-full bg-slate-100 border border-slate-200 grid place-items-center text-sm text-slate-600">Mic khul raha hai… (permission maange to Allow dabaiye)</div></div>';
        else recEl.innerHTML = '';
      }
      /* v10.2 WhatsApp-style preview: ▶ suniye · 🗑 delete · ↑ bhejiye — audio + text go as ONE message, text cannot be edited */
      const ICON_BIN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
      function drawDraft() {
        const n = draft; if (!n) { recEl.innerHTML = ''; return; }
        const ready = !!n.transcript && n.status !== 'sending';
        recEl.innerHTML = `<div class="p-3"><div class="flex items-end gap-2">
            <button type="button" data-rc="trash" class="w-11 h-11 rounded-full grid place-items-center flex-none text-red-600 bg-white border border-red-200 hover:bg-red-50" aria-label="Voice delete kariye" title="Delete — dobara boliye">${ICON_BIN}</button>
            <div class="flex-1 min-w-0 rounded-2xl rounded-br-md bg-wa text-white px-3 py-2 shadow-sm">${PK.vnote.html({ note: n })}</div>
            <button type="button" data-rc="dsend" ${ready ? '' : 'disabled'} class="w-12 h-12 rounded-full grid place-items-center flex-none bg-wa text-white hover:bg-wa-dark disabled:opacity-40 disabled:cursor-not-allowed" aria-label="Voice aur text bhejiye" title="Bhejiye">${ICON_UP}</button>
          </div>
          <p class="text-[11px] text-slate-500 text-center mt-1">${n.status === 'sending' ? 'Text ban raha hai…' : ready ? '▶ suniye · text galat ho to 🗑 delete karke dobara boliye · ↑ bhejiye' : '🗑 delete karke dobara boliye'}</p></div>`;
        PK.vnote.attach(recEl);
      }
      function discardDraft(msg) {
        if (draft && PK.vnote) { if (PK.vnote.isPlaying && PK.vnote.isPlaying(draft)) PK.vnote.stop(); PK.vnote.forget(draft); }
        draft = null; job++; setMode('idle'); setNote(msg || '', 'info');
      }
      /** One message: the voice note with its words. Saved on the server in the background. */
      function sendVoice(n) {
        draft = null; setMode('idle'); setNote('');
        n.status = 'saving';
        push({ from: 'me', kind: 'voice', note: n });
        saveVoice(n).then((r) => { n.id = r.id; n.at = r.at; n.status = 'saved'; }, (e) => { n.status = 'local'; n.err = e.code === 'VN_SAVE' ? e.message : 'Sirf is phone par (save nahi hua)'; })
          .finally(() => { if (document.getElementById('wb-msgs')) drawMsgs(); });
        return send(n.transcript, { voice: true });
      }
      async function saveVoice(n) {
        const r = await PK.api('transcribe', { action: 'voice_save', audioBase64: await toB64(n.blob), mimeType: String(n.blob.type || 'audio/webm').split(';')[0], client_id: String(c.id), transcript: n.transcript, note: { dur: n.dur, peaks: n.peaks } });
        return r.note;
      }
      function startWave() {
        levels = new Array(BARS).fill(0.06); levHist = [];
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC && stream) {
          try {
            actx = new AC();
            const src = actx.createMediaStreamSource(stream);
            analyser = actx.createAnalyser(); analyser.fftSize = 512; src.connect(analyser);
            if (actx.state === 'suspended' && actx.resume) actx.resume().catch(() => {});
          } catch (e) { actx = null; analyser = null; }
        }
        const buf = analyser ? new Uint8Array(analyser.fftSize) : null;
        let last = 0;
        const frame = (t) => {
          raf = rAF(frame);
          if (t - last < 70) return; last = t;
          if (recPausedAt) return;                                        // paused → waveform + time stand still
          let lv;
          if (analyser) { analyser.getByteTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; } lv = Math.min(1, Math.sqrt(sum / buf.length) * 5); }
          else lv = 0.15 + Math.random() * 0.45;                         // no Web Audio → gentle animation
          levels.push(Math.max(0.06, lv)); levels.shift(); if (levHist.length < 1200) levHist.push(lv);
          for (let i = 0; i < bars.length; i++) bars[i].style.height = `${Math.round(5 + levels[i] * 28)}px`;
          const tm = recEl.querySelector('[data-rtime]');
          if (tm) tm.textContent = fmtRec(recElapsed());
        };
        raf = rAF(frame);
      }
      function stopWave() {
        if (raf) cAF(raf); raf = 0;
        if (actx) { try { actx.close(); } catch (e) { /* ignore */ } }
        actx = null; analyser = null;
      }
      const langBtn = $('#wb-lang');
      function drawLang() {
        const hi = ui.lang === 'hi-IN';
        langBtn.textContent = hi ? 'हिं' : 'EN';
        langBtn.title = hi ? 'Voice: Hindi / Hinglish (hi-IN) — badalne ke liye dabaiye' : 'Voice: English (en-IN) — badalne ke liye dabaiye';
        langBtn.setAttribute('aria-label', hi ? 'Voice language Hindi, tap for English' : 'Voice language English, tap for Hindi');
        micBtn.setAttribute('aria-label', hi ? 'Record voice in Hindi' : 'Record voice in English');
      }
      /* ---- v8: speaker ON / OFF (AI Speaking) ---- */
      const spkBtn = $('#wb-spk');
      const ICON_SPK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
      const ICON_MUTE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="m23 9-6 6M17 9l6 6"/></svg>';
      function drawSpk() {
        if (!spkBtn || !document.body.contains(spkBtn)) return;
        const V = PK.voice, show = !!V && V.available();
        spkBtn.classList.toggle('hidden', !show);
        if (!show) return;
        const on = V.on(), k = V.cfg(), why = V.stoppedReason();
        spkBtn.innerHTML = on ? ICON_SPK : ICON_MUTE;
        spkBtn.setAttribute('aria-pressed', String(on));
        spkBtn.setAttribute('aria-label', on ? 'AI bol raha hai — band karne ke liye dabaiye' : 'AI bolna band — chalu karne ke liye dabaiye');
        spkBtn.title = why === 'wallet' ? 'Wallet khatam — bolna band' : on ? `AI jawab bolkar sunayega${PK.isAdmin() ? '' : ` · ₹${k.fee} har jawab`} — band karne ke liye dabaiye` : 'Bolna band (koi charge nahi) — chalu karne ke liye dabaiye';
        spkBtn.className = `w-10 h-10 sm:w-12 sm:h-12 rounded-full grid place-items-center flex-none border ${on ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'bg-white border-slate-300 text-slate-400'} hover:bg-slate-50`;
      }
      if (spkBtn) spkBtn.onclick = () => {
        const V = PK.voice; if (!V) return;
        if (V.stoppedReason() === 'wallet') return setNote('🔇 AI wallet mein balance khatam — recharge ke baad bolna chalu hoga.', 'error');
        V.setMuted(V.on()); setNote(V.on() ? `🔊 AI ab jawab bolkar sunayega${PK.isAdmin() ? '' : ` (₹${V.cfg().fee} har jawab, wallet se)`}.` : '🔇 Bolna band — koi charge nahi.', 'info');
      };
      liveUI = { setNote, drawSpk };
      drawSpk();

      langBtn.onclick = () => { ui.lang = ui.lang === 'hi-IN' ? 'en-IN' : 'hi-IN'; try { localStorage.setItem('pk-mic-lang', ui.lang); } catch (e) { /* storage blocked */ } drawLang(); };
      drawLang();

      function pickMime() {
        if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== 'function') return '';
        return MIME_PREF.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || '';
      }
      function releaseMic() {
        clearTimeout(stopT); stopT = null; stopWave();
        if (stream) { stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* already stopped */ } }); stream = null; }
      }
      function micErrorText(e) {
        const n = (e && e.name) || '';
        if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError') return 'Mic ki permission band hai. Address bar mein 🔒 / mic icon par tap karke "Allow" kariye (phone: browser Settings → Site settings → Microphone), phir dobara mic dabaiye.';
        if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') return 'Koi microphone nahi mila. Mic / earphone lagaiye ya device settings check kariye.';
        if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'Mic kisi aur app mein busy hai (call, dusra tab ya app). Use band karke dobara try kariye.';
        return `Mic start nahi hua: ${n || 'Error'}${e && e.message ? ` — ${e.message}` : ''}`;
      }
      async function startRec() {
        setNote('');
        if (window.isSecureContext === false) return voiceError('Mic sirf https:// link par chalta hai. Site ko https se kholiye.');
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || !window.MediaRecorder) {
          return voiceError('Is browser mein audio recording support nahi hai. Chrome, Edge ya Safari ka naya version use kariye — tab tak likhkar bhejiye.');
        }
        if (aiOff) {     // v51: one bad answer earlier must not switch voice off for the whole session — ask the server again
          try { const r = await PK.api('ai-chat', { action: 'status', client_id: String(c.id) }); aiOff = !r.ai; if (r.ai) setAiBadge('ai'); } catch (e) { /* still off */ }
        }
        if (aiOff) return voiceError('Voice ke liye AI abhi set nahi hai — Super Admin → AI Setup keys check kariye. Tab tak likhkar bhejiye.');
        if (walletEmpty) return voiceError(walletMsg || 'AI wallet mein balance khatam — Pree Khata team se recharge karaiye. Tab tak likhkar bhejiye.');
        sendAfter = false;
        setMode('starting');
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
        catch (e) { setMode('idle'); return voiceError(micErrorText(e)); }
        if (!document.body.contains(micBtn) || mode !== 'starting') { releaseMic(); return; }     // left the page / cancelled meanwhile
        const mime = pickMime();
        try { recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 }); }
        catch (e) {
          try { recorder = new MediaRecorder(stream); }
          catch (e2) { releaseMic(); setMode('idle'); return voiceError(`Recording start nahi hui: ${e2.name || ''} ${e2.message || e2}`.trim()); }
        }
        chunks = []; recCancel = false;
        recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
        recorder.onerror = (ev) => { const er = ev.error || ev; recCancel = true; releaseMic(); setMode('idle'); voiceError(`Recording ruk gayi: ${er.name || ''} ${er.message || ''}`.trim()); };
        recorder.onstop = () => onRecStop(mime);
        try { recorder.start(1000); }
        catch (e) { releaseMic(); setMode('idle'); return voiceError(`Recording start nahi hui: ${e.name || ''} ${e.message || e}`.trim()); }
        recStart = Date.now(); recPausedAt = 0; recPausedMs = 0; setMode('rec'); startWave();
        stopT = setTimeout(() => stopRec(false, false), MAX_REC_MS);    // auto-stop → text into the box
      }
      /** cancel = throw away · send = transcribe and send at once (else the text goes into the typing box) */
      function stopRec(cancel, sendNow = false) {
        recCancel = !!cancel; sendAfter = !cancel && !!sendNow;
        clearTimeout(stopT); stopWave();
        if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (e) { releaseMic(); setMode('idle'); } }
        else { releaseMic(); if (mode !== 'idle') setMode('idle'); }
      }
      async function onRecStop(mime) {
        const took = recElapsed(); recPausedAt = 0; recPausedMs = 0;
        releaseMic(); drawLang();
        if (recCancel) { setMode('idle'); setNote(''); inputEl.focus(); return; }
        const type = (recorder && recorder.mimeType) || mime || (chunks[0] && chunks[0].type) || 'audio/webm';
        const blob = new Blob(chunks, { type });
        chunks = [];
        if (took < 700 || blob.size < 1000) { setMode('idle'); return setNote('Recording bahut chhoti thi — mic dabaiye, poora boliye, phir ■ Stop dabaiye.'); }
        const my = ++job;
        const note = { lid: `l${Date.now()}`, blob, dur: took, peaks: PK.vnote ? PK.vnote.peaks(levHist) : [], status: 'sending', client_id: key };
        const now2 = sendAfter && PK.vnote; sendAfter = false;
        if (PK.vnote && !now2) { draft = note; setMode('draft'); }        // ■ Stop → preview first
        else setMode('busy');
        try {
          const r = await transcribe(blob, took);
          if (my !== job) return;                                       // deleted / cancelled while waiting
          note.transcript = r.text; note.status = r.text ? 'ready' : 'empty';
          if (!r.text) note.err = 'Kuch saaf sunai nahi diya — 🗑 delete karke dobara boliye';
          if (!PK.vnote) {                                              // (voicenote.js missing) old behaviour: text → send
            setMode('idle'); if (r.text) return send(r.text); return setNote('Kuch saaf sunai nahi diya — mic ke paas dobara boliye.');
          }
          if (now2) {
            if (!r.text) { draft = note; setMode('draft'); return; }   // nothing understood → show preview to delete
            return sendVoice(note);
          }
          if (draft === note && mode === 'draft') drawDraft();
        } catch (e) {
          if (my !== job) return;
          if (e.code === 'NO_AI') { aiOff = true; setAiBadge('off'); }
          if (e.code === 'WALLET_EMPTY') { walletEmpty = true; walletMsg = e.message; setAiBadge('wallet'); }
          if (PK.vnote) { note.status = 'empty'; note.err = e.message || String(e); draft = note; setMode('draft'); return; }
          setMode('idle'); voiceError(e.message || String(e));
        }
      }
      recEl.addEventListener('click', (e) => {
        const b = e.target.closest('[data-rc]'); if (!b) return;
        const a = b.dataset.rc;
        if (a === 'cancel') stopRec(true);
        else if (a === 'pause') pauseRec();
        else if (a === 'resume') resumeRec();
        else if (a === 'stop') stopRec(false, false);
        else if (a === 'send') stopRec(false, true);
        else if (a === 'abort') { job++; sendAfter = false; setMode('idle'); setNote('Voice cancel kar di.', 'info'); }
        else if (a === 'trash') discardDraft('🗑 Voice delete kar di — mic dabakar dobara boliye.');
        else if (a === 'dsend' && draft && draft.transcript) sendVoice(draft);
      });
      const onEsc = (e) => { if (e.key === 'Escape' && (mode === 'rec' || mode === 'starting')) { e.preventDefault(); stopRec(true); } };
      document.addEventListener('keydown', onEsc);
      const toB64 = (blob) => new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(',')[1] || '');
        fr.onerror = () => rej(new Error('Audio padh nahi paye'));
        fr.readAsDataURL(blob);
      });
      const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Server ne time par jawab nahi diya — internet check karke dobara boliye')), ms))]);
      async function transcribe(blob, durMs) {
        const tq = await trimQuiet(blob);                               // v73: quiet start / end cut → fewer paid seconds
        if (tq) { blob = tq.blob; durMs = tq.ms; }
        const body = (b64, mimeType) => ({ audioBase64: b64, mimeType, lang: ui.lang, client_id: String(c.id), dur_ms: Math.round(Number(durMs) || 0), trimmed_ms: tq ? tq.cut : 0 });   // v26: length → per-second voice providers
        const mimeType = String(blob.type || 'audio/webm').split(';')[0];
        let r;
        try { r = await withTimeout(PK.api('transcribe', body(await toB64(blob), mimeType)), 35000); }
        catch (e) {
          if (e.code !== 'AUDIO_FORMAT') throw e;
          const wav = await toWav(blob);                             // Gemini did not take webm/mp4 → send 16 kHz WAV once
          r = await withTimeout(PK.api('transcribe', body(await toB64(wav), 'audio/wav')), 35000);
        }
        return { text: String((r && r.transcript) || '').trim(), note: r && r.note };
      }
      /** Decodes a recorded clip (webm / mp4 / wav) into PCM. */
      async function decodeClip(blob) {
        const AC = window.AudioContext || window.webkitAudioContext, OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!AC || !OAC) throw new Error('Is browser ka audio format Gemini nahi le raha aur convert bhi nahi ho saka — Chrome / Edge / Safari update kariye');
        const ac = new AC();
        try {
          const buf = blob.arrayBuffer ? await blob.arrayBuffer() : await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsArrayBuffer(blob); });
          return await new Promise((res, rej) => { const p = ac.decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
        } catch (e) { throw new Error(`Audio convert nahi hua: ${e && e.message ? e.message : e}`); }
        finally { try { ac.close(); } catch (e) { /* ignore */ } }
      }
      /** PCM (from..to seconds) → 16 kHz mono 16-bit WAV (officially supported by Gemini and Sarvam). */
      async function wavOf(decoded, from = 0, to = decoded.duration) {
        const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        const rate = 16000, len = Math.max(1, Math.ceil((to - from) * rate));
        const off = new OAC(1, len, rate);
        const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start(0, from, to - from);
        const out = await new Promise((res, rej) => { off.oncomplete = (ev) => res(ev.renderedBuffer); const p = off.startRendering(); if (p && p.then) p.then(res, rej); });
        const pcm = out.getChannelData(0), view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
        const str = (o, t) => { for (let i = 0; i < t.length; i++) view.setUint8(o + i, t.charCodeAt(i)); };
        str(0, 'RIFF'); view.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
        view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); str(36, 'data'); view.setUint32(40, pcm.length * 2, true);
        for (let i = 0; i < pcm.length; i++) { const v = Math.max(-1, Math.min(1, pcm[i])); view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
        return new Blob([view], { type: 'audio/wav' });
      }
      /** Decodes the clip and re-encodes it as 16 kHz mono 16-bit WAV (officially supported by Gemini). */
      async function toWav(blob) { return wavOf(await decodeClip(blob)); }
      /** v73: voice → text is paid per SECOND of audio → the quiet start (before speaking) and end (before ■ Stop) are cut off.
          Pauses between words stay. Only when it saves 0.8 s or more; on any problem the clip goes as it was. */
      PK.voiceTrim = PK.voiceTrim || {};
      async function trimQuiet(blob) {
        try {
          const d = await decodeClip(blob);
          const ch = d.getChannelData(0), sr = d.sampleRate, fl = Math.max(1, Math.round(sr * 0.02)), frames = Math.floor(ch.length / fl);
          if (frames < 25) return null;
          const rms = new Float32Array(frames); let peak = 0;
          for (let f = 0; f < frames; f++) { let x = 0; for (let i = f * fl, e = i + fl; i < e; i++) x += ch[i] * ch[i]; rms[f] = Math.sqrt(x / fl); if (rms[f] > peak) peak = rms[f]; }
          if (peak < 0.004) return null;                                   // all quiet → the server says "kuch sunai nahi diya"
          const thr = Math.max(peak * 0.1, 0.004);
          let a = 0; while (a < frames && rms[a] < thr) a++;
          let b = frames - 1; while (b > a && rms[b] < thr) b--;
          const from = Math.max(0, a * 0.02 - 0.35), to = Math.min(d.duration, (b + 1) * 0.02 + 0.5);
          if (d.duration - (to - from) < 0.8 || to - from < 0.5) return null;
          return { blob: await wavOf(d, from, to), ms: Math.round((to - from) * 1000), cut: Math.round((d.duration - (to - from)) * 1000) };
        } catch (e) { return null; }
      }
      PK.voiceTrim.test = trimQuiet;   // (tests)
      micBtn.onclick = () => { if (mode === 'idle') startRec(); };

      /* Realtime */
      let channel = null;
      try {
        channel = PK.sb.channel('bills-' + key)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'bills', filter: `client_id=eq.${c.id}` }, PK.u.debounce(() => { billsCache.clear(); loadBills().catch(() => {}); }, 400))
          .subscribe((st) => { const l = $('#wb-live'); if (l) l.textContent = st === 'SUBSCRIBED' ? '● live' : ''; });
      } catch (e) { /* optional */ }
      PK.onLeave(() => { liveUI = null; if (PK.voice) PK.voice.stop(); if (PK.vnote) PK.vnote.stop(); draft = null; if (mode === 'rec') stopRec(true); job++; releaseMic(); document.removeEventListener('keydown', onEsc); if (channel) PK.sb.removeChannel(channel); });

      setAiBadge(aiOff ? 'off' : 'ai');
      // AI / wallet status: re-used for 2 minutes (and re-checked at once when the wallet was empty, so a recharge works straight away)
      if (aiStatus.cid !== key || Date.now() - aiStatus.at > 120000 || walletEmpty) {
        aiChecked = true;
        PK.api('ai-chat', { action: 'status', client_id: String(c.id) }).then((r) => {
          aiStatus = { cid: key, at: Date.now() };
          aiOff = !r.ai; walletEmpty = !!(r.wallet && r.wallet.empty);
          if (walletEmpty) walletMsg = `AI wallet mein balance khatam (₹${Number(r.wallet.balance || 0).toFixed(2)}). Pree Khata team se recharge karaiye — tab tak likhkar bhejiye.`;
          aiLabel = r.label || 'Gemini AI';
          setAiBadge(r.ai ? 'ai' : 'off');
        }).catch((e) => { if (e.status === 501) { aiOff = true; setAiBadge('off'); } else aiStatus = { cid: '', at: 0 }; });   // v51: a stray 404 / network error → just check again next time
      }
      // Live Bills: show the last copy at once, then refresh in the background
      const cb0 = billsCache.get(billsKey()), cb = cb0 && cb0.ver === cacheVer() ? cb0 : null;    // nothing written since
      if (cb) { invoices = cb.invoices; todaySale = cb.todaySale; todayCount = cb.todayCount; }
      drawKpis(); renderSamples(); drawMsgs();
      if (PURTAB) { await PK.purchase.mount($('#wb-purchase'), { transcribe: (blob, ms) => transcribe(blob, ms) }); return; }   // v55: Purchase tab (Live Bills not needed there)
      if (MANUAL) PK.manual.mount($('#wb-manual'), { onSaved: () => { billsCache.clear(); loadBills().catch(() => {}); drawKpis(); } });
      else if (PK.voice) PK.voice.greetOnce();          // v8: Hindi greeting right after login (clients + staff)
      if (cb) { drawBills(); loadBills().catch(() => {}); } else await loadBills();
    },
  });
})(window.PK);
