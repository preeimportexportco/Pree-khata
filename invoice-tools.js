/* =====================================================================
   Pree Khata — invoice-tools.js  (v7)
   Bill edit / delete with the v6 rules:
   • Continuous series per shop: GT-0001, GT-0002 … (prefix + digits set in Access → Invoice series)
   • Edit the WHOLE bill: invoice number, date, party, every line, add / remove items
   • E-Way Bill generated → bill is LOCKED; only Vehicle No. and Transport ID can change
   • Delete without E-Way Bill → its number is reused by the next new bill
     Delete with E-Way Bill  → its number is retired (never reused)
   • Who may edit / delete is set per login in Access (Super Admin always can)
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num, r2 } = PK.u;
  const I = (PK.invoice = {});
  const ewbActive = (g) => g.rows.some((r) => r.eway_bill_no && r.eway_status !== 'CANCELLED');
  const ewbAny = (g) => g.rows.some((r) => r.eway_bill_no);
  const myPerm = (kind) => {
    if (PK.isAdmin()) return true;
    const p = PK.state.profile || {};
    const v = kind === 'delete' ? p.can_delete_bills : p.can_edit_bills;
    return v === null || v === undefined ? p.role === 'client' : !!v;
  };
  I.myPerm = myPerm;
  /** Show the Edit / Delete button for this bill? */
  I.can = (kind, g) => {
    if (!myPerm(kind)) return false;
    if (kind === 'delete' && g && ewbAny(g)) return PK.isAdmin() || PK.isOwner();
    return true;
  };
  I.locked = (g) => ewbActive(g);

  /* ---------------- v7: find / load a bill by number (chat + voice) ---------------- */
  /** rows of one invoice → { invoice_no, party_name, sale_date, rows, total, gst } */
  I.group = (rows) => {
    if (!rows || !rows.length) return null;
    const r0 = rows[0];
    const g = { invoice_no: r0.invoice_no, party_name: r0.party_name, sale_date: r0.sale_date, client_id: r0.client_id, rows, total: 0, gst: 0, by: r0.created_by_name };
    for (const r of rows) { g.total = r2(g.total + num(r.total_amount)); g.gst = r2(g.gst + num(r.gst_amount)); }
    return g;
  };
  I.load = async (clientId, invoiceNo) => {
    if (!invoiceNo) return null;
    const { data, error } = await PK.sb.from('bills').select('*').eq('client_id', clientId).eq('invoice_no', invoiceNo);
    if (error) throw new Error(error.message);
    return I.group(data || []);
  };
  const trailingNum = (v) => { const m = String(v || '').match(/(\d+)\D*$/); return m ? Number(m[1]) : null; };
  /**
   * "GT-0012", "gt 12", "GT0012", "12", "bill no 12" → the real invoice number of this shop.
   * → { invoice_no } | { choices: [invoice_no…] } | { none: true }
   */
  I.find = async (clientId, spoken) => {
    const raw = String(spoken || '').toUpperCase().replace(/\s+/g, '').replace(/^(BILL|INVOICE|INV|NO\.?|NUMBER|#)+/, '');
    if (!raw) return { none: true };
    const exact = await PK.sb.from('bills').select('invoice_no').eq('client_id', clientId).ilike('invoice_no', raw.replace(/[%_\\]/g, (ch) => `\\${ch}`)).limit(1);
    if (!exact.error && exact.data && exact.data[0]) return { invoice_no: exact.data[0].invoice_no };
    const n = trailingNum(raw);
    if (n === null) return { none: true };
    const letters = raw.replace(/[^A-Z]/g, '');
    const { data, error } = await PK.sb.from('bills').select('invoice_no').eq('client_id', clientId).ilike('invoice_no', `%${n}`).limit(500);
    if (error) throw new Error(error.message);
    const hits = [...new Set((data || []).map((r) => r.invoice_no).filter((v) => v && trailingNum(v) === n && (!letters || String(v).toUpperCase().replace(/[^A-Z]/g, '').startsWith(letters))))];
    if (hits.length === 1) return { invoice_no: hits[0] };
    if (hits.length > 1) return { choices: hits.slice(0, 6) };
    return { none: true };
  };
  /** latest invoices of the shop (optionally of one party) → [{ invoice_no, party_name, sale_date, total }] */
  I.recent = async (clientId, partyName = null, limit = 6) => {
    let q = PK.sb.from('bills').select('invoice_no,party_name,sale_date,total_amount').eq('client_id', clientId).not('invoice_no', 'is', null);
    if (partyName) q = q.eq('party_name', partyName);
    const { data, error } = await q.order('sale_date', { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    const m = new Map();
    for (const r of data || []) { const g = m.get(r.invoice_no) || { invoice_no: r.invoice_no, party_name: r.party_name, sale_date: r.sale_date, total: 0 }; g.total = r2(g.total + num(r.total_amount)); m.set(r.invoice_no, g); }
    return [...m.values()].slice(0, limit);
  };
  /** Opens the bill and the browser's print dialog. */
  I.print = async (clientId, invoiceNo) => {
    const g = await I.load(clientId, invoiceNo);
    if (!g) return PK.toast(`Bill ${invoiceNo} nahi mila`, 'warn');
    await PK.showInvoice(g.rows);
    setTimeout(() => { try { window.print(); } catch (e) { /* print not available */ } }, 350);
  };

  /* ---------------- Edit ---------------- */
  I.edit = (g, done) => (ewbActive(g) ? transportForm(g, done) : fullForm(g, done));

  function fullForm(g, done) {
    const S = PK.state, c = PK.client() || {}, FX = g.rows[0] && g.rows[0].currency === 'CNY', fx = FX ? num(g.rows[0].fx_rate) : 1, gstOn = !!c.gst_enabled && !FX;   // v55: ¥ bill → rates in ¥
    const mon = (v) => (FX ? PK.money(v, 'CNY') : rs(v));
    const paid = (() => { const r0 = g.rows[0]; const st = r0.payment_status; return st === 'paid' && !num(r0.paid_amount) ? g.total : num(r0.paid_amount); })();
    const dateVal = PK.u.dayKey(g.sale_date);
    const lines = g.rows.map((r) => { const tx = num(r.total_amount) - num(r.gst_amount); return { id: String(r.id), name: r.item_name, unit: PK.unitOf ? PK.unitOf(r) : '', qty: num(r.qty), rate: FX ? num(r.rate_fc) : num(r.rate), pct: FX ? 0 : tx > 0 ? (num(r.gst_amount) / tx) * 100 : 0 }; });
    const itemOpts = S.items.map((i) => `<option value="${esc(i.id)}">${esc(i.name)} · ${esc(PK.whName(i.warehouse_id))} · stock ${nf(i.stock)} ${esc(i.unit || '')}</option>`).join('');
    const m = PK.modal({ title: `Edit bill ${g.invoice_no || ''}`, wide: true, body: `
      <form class="space-y-3">
        <div class="grid sm:grid-cols-3 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Invoice No.</span><input name="inv" maxlength="30" autocapitalize="characters" class="${PK.cls.input} font-mono" value="${esc(g.invoice_no || '')}" placeholder="${g.invoice_no ? '' : 'e.g. GT-0012'}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Date</span><input name="date" type="date" class="${PK.cls.input}" value="${esc(dateVal)}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Party</span><div class="relative" data-ta-host><input name="party" data-ta="party" autocomplete="off" class="${PK.cls.input}" value="${esc(g.party_name)}"></div></label>
        </div>
        <div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Item</th><th class="${PK.cls.th}">Qty</th><th class="${PK.cls.th}">Rate (${FX ? '¥' : '₹'})</th><th class="${PK.cls.th} text-right">Total</th><th></th></tr></thead><tbody data-lines></tbody></table></div>
        <div class="flex flex-wrap items-end gap-2 bg-slate-50 rounded-xl p-2">
          <label class="block flex-1 min-w-[200px]"><span class="block text-xs font-semibold text-slate-500 mb-1">+ Item jodo</span><select data-additem class="${PK.cls.input} !h-10"><option value="">— item chuniye —</option>${itemOpts}</select></label>
          <button type="button" data-addbtn class="${PK.cls.btnSm} bg-white border border-slate-300 h-10">Add line</button>
        </div>
        <div class="flex justify-between font-bold text-lg"><span>Naya total</span><span data-total></span></div>
        ${FX ? `<p class="text-xs text-slate-500">¥ bill · 1 ¥ = ₹${nf(fx)} · ₹ value apne aap banegi</p>` : ''}
        ${paid > 0 ? `<p class="text-xs text-slate-500">Is bill par ${rs(paid)} mil chuke hain — total isse kam nahi ho sakta.</p>` : ''}
        <p class="text-xs text-slate-500">Stock aur udhaar apne aap adjust honge. Invoice number badla to purana number naye bill ke liye free ho jata hai.</p>
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save changes</button>
      </form>` });
    const f = m.el.querySelector('form'), body = m.el.querySelector('[data-lines]'), err = m.el.querySelector('[data-err]');
    const draw = () => {
      body.innerHTML = lines.map((l, i) => `<tr class="border-b border-slate-100" data-i="${i}">
        <td class="${PK.cls.td} font-semibold">${esc(l.name)}${l.item_id ? ' <span class="text-[10px] font-bold text-emerald-700">NEW</span>' : ''}${gstOn ? `<div class="text-xs text-slate-500">GST ${Math.round(l.pct)}%</div>` : ''}</td>
        <td class="${PK.cls.td}"><input data-q type="number" min="0" step="any" class="w-24 h-10 px-2 rounded-lg border border-slate-300 bg-white" value="${esc(l.qty)}" aria-label="Qty ${esc(l.name)}">${l.unit ? ` <span class="text-xs text-slate-500">${esc(l.unit)}</span>` : ''}</td>
        <td class="${PK.cls.td}"><input data-r type="number" min="0" step="any" class="w-28 h-10 px-2 rounded-lg border border-slate-300 bg-white" value="${esc(l.rate)}" aria-label="Rate ${esc(l.name)}"></td>
        <td class="${PK.cls.td} text-right font-semibold" data-t></td>
        <td class="${PK.cls.td} text-right"><button type="button" data-rm="${i}" class="w-9 h-9 rounded-lg text-red-600 hover:bg-red-50 text-lg" aria-label="Remove ${esc(l.name)}" ${lines.length <= 1 ? 'disabled title="Kam se kam ek item"' : ''}>✕</button></td></tr>`).join('');
      recalc();
    };
    const recalc = () => {
      let t = 0;
      body.querySelectorAll('[data-i]').forEach((tr) => {
        const l = lines[Number(tr.dataset.i)];
        l.qty = num(tr.querySelector('[data-q]').value); l.rate = num(tr.querySelector('[data-r]').value);
        const tx = r2(l.qty * l.rate), v = r2(tx + r2((tx * l.pct) / 100)); tr.querySelector('[data-t]').textContent = mon(v); t += v;
      });
      m.el.querySelector('[data-total]').textContent = FX ? `${mon(t)} (${rs(r2(t * fx))})` : rs(t);
    };
    body.addEventListener('input', recalc);
    body.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b && lines.length > 1) { recalc(); lines.splice(Number(b.dataset.rm), 1); draw(); } });
    m.el.querySelector('[data-addbtn]').onclick = () => {
      const id = m.el.querySelector('[data-additem]').value; if (!id) return;
      const it = S.items.find((x) => String(x.id) === id); if (!it) return;
      recalc();
      lines.push({ item_id: String(it.id), name: it.name, unit: it.unit || '', qty: 1, rate: FX ? (fx > 0 ? r2(num(it.rate) / fx) : 0) : num(it.rate), pct: gstOn ? num(it.gst_percent) : 0 });
      m.el.querySelector('[data-additem]').value = ''; draw();
    };
    draw();
    f.onsubmit = async (e) => {
      e.preventDefault(); recalc();
      if (lines.some((l) => l.qty <= 0)) { err.textContent = 'Qty 0 se zyada honi chahiye (item hatana ho to ✕ dabaiye)'; err.classList.remove('hidden'); return; }
      const invIn = f.elements.inv.value.trim();   // v21.1: same number in other case = unchanged (K/Bag/508 stays as it is)
      const data = { invoice_no: !invIn || invIn.toUpperCase() === String(g.invoice_no || '').toUpperCase() ? null : invIn, sale_date: f.elements.date.value || null, party_name: f.elements.party.value.trim(),
        lines: lines.map((l) => { const rate = FX ? l.rate * fx : l.rate; return l.item_id ? { item_id: l.item_id, qty: l.qty, rate } : { id: l.id, qty: l.qty, rate }; }) };
      if (data.sale_date === dateVal) delete data.sale_date;
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
      const { data: r, error } = await PK.sb.rpc('pk_edit_bill', { p_client: String(PK.state.clientId), p_invoice: g.invoice_no || null, p_bill_id: g.invoice_no ? null : String(g.rows[0].id), p_data: data });
      if (error) { err.textContent = error.message; err.classList.remove('hidden'); btn.disabled = false; return; }
      await PK.loadClientData(); PK.emit('bill:saved'); m.close();
      PK.toast(`Bill ${r.invoice_no || ''} update ho gaya · ${rs(r.total)}`); if (done) done(r);
    };
  }

  /** E-Way Bill exists → only Vehicle No. and Transport ID (sent to the E-Way Bill system too). */
  function transportForm(g, done) {
    const r0 = g.rows.find((r) => r.eway_bill_no) || g.rows[0];
    const m = PK.modal({ title: `Bill ${g.invoice_no || ''} — E-Way Bill locked`, body: `
      <form class="space-y-3">
        <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm">🔒 E-Way Bill <b class="font-mono">${esc(r0.eway_bill_no)}</b> bana hai, isliye bill ki baaki details lock hain. Sirf <b>Vehicle No.</b> aur <b>Transport ID</b> badal sakte hain.</div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Vehicle No.</span><input name="veh" autocapitalize="characters" class="${PK.cls.input} font-mono uppercase" value="${esc(r0.vehicle_no || '')}" placeholder="UP14AB1234"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Vehicle badalne ka reason</span><select name="reason" class="${PK.cls.input}"><option value="1">Breakdown</option><option value="2">Transshipment</option><option value="3">Others</option><option value="4" selected>First time / correction</option></select></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Transport ID <span class="font-normal text-slate-400">(Transporter GSTIN / TRANSIN, 15 characters)</span></span><input name="tid" maxlength="15" autocapitalize="characters" class="${PK.cls.input} font-mono uppercase" value="${esc(r0.transporter_id || '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Transporter name (optional)</span><input name="tname" maxlength="100" class="${PK.cls.input}" value="${esc(r0.transporter_name || '')}"></label>
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const veh = f.elements.veh.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), tid = f.elements.tid.value.toUpperCase().replace(/\s/g, ''), tname = f.elements.tname.value.trim();
      const ids = g.rows.map((r) => r.id);
      const vehChanged = veh && veh !== String(r0.vehicle_no || '').toUpperCase(), tidChanged = tid && tid !== String(r0.transporter_id || '').toUpperCase();
      if (!vehChanged && !tidChanged) { err.textContent = 'Kuch badla nahi'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button'); btn.disabled = true;
      try {
        if (vehChanged) await PK.api('eway', { action: 'update_vehicle', bill_ids: ids, vehicle_no: veh, reason_code: f.elements.reason.value, reason_remark: 'Vehicle updated', transporter_name: tname || undefined });
        if (tidChanged) await PK.api('eway', { action: 'update_transporter', bill_ids: ids, transporter_id: tid, transporter_name: tname || undefined });
        m.close(); PK.toast('Vehicle / Transport ID update ho gaya'); PK.emit('bill:saved'); if (done) done();
      } catch (x) { err.textContent = x.message + (x.details && x.details.missing ? ` (${x.details.missing.join(', ')})` : ''); err.classList.remove('hidden'); btn.disabled = false; }
    };
  }

  /* ---------------- Delete ---------------- */
  I.remove = async (g, done) => {
    const r0 = g.rows[0];
    const st = r0.payment_status || (PK.u.isCash(r0.whatsapp_message) ? 'paid' : 'udhaar');
    const paid = st === 'paid' && !num(r0.paid_amount) ? g.total : num(r0.paid_amount), due = Math.max(0, r2(g.total - paid));
    const hasEwb = ewbAny(g), active = ewbActive(g);
    const numberNote = !g.invoice_no ? ''
      : hasEwb ? `<div class="mt-3 rounded-xl bg-red-50 border border-red-200 p-3">🔒 Is bill ka E-Way Bill${active ? ` (<b class="font-mono">${esc((g.rows.find((r) => r.eway_bill_no) || {}).eway_bill_no)}</b>, ACTIVE)` : ''} bana tha — invoice number <b class="font-mono">${esc(g.invoice_no)}</b> <b>retire</b> ho jayega; agla bill agla number lega.${active ? '<br><b>Dhyan dein:</b> govt portal par E-Way Bill apne aap cancel nahi hoga — 24 ghante ke andar E-Way Bills page se cancel kariye.' : ''}</div>`
      : `<div class="mt-3 rounded-xl bg-blue-50 border border-blue-200 p-3">Invoice number <b class="font-mono">${esc(g.invoice_no)}</b> free ho jayega — agla naya bill yahi number lega (series mein gap nahi rahega).</div>`;
    const ok = await PK.confirm({ title: `Delete bill ${g.invoice_no || ''}?`, html: `<b>${esc(g.party_name)}</b> · ${rs(g.total)}<br>${g.rows.map((r) => `${esc(PK.qtyU(r))} × ${esc(r.item_name)}`).join(', ')}<br><br>Stock wapas jud jayega${st === 'udhaar' || st === 'partial' ? `, party ka ${rs(due)} udhaar hat jayega` : ''}${paid > 0 ? ` aur ${rs(paid)} ki payment entry bhi hat jayegi` : ''}. Yeh wapas nahi hoga.${numberNote}` });
    if (!ok) return;
    const { data, error } = await PK.sb.rpc('pk_delete_invoice', { p_client: String(PK.state.clientId), p_invoice: g.invoice_no || null, p_bill_id: g.invoice_no ? null : String(g.rows[0].id) });
    if (error) return PK.toast(error.message, 'error');
    await PK.loadClientData(); PK.emit('bill:saved');
    PK.toast(`Bill delete ho gaya · ${data.deleted_lines} item ka stock wapas${data.retired ? ` · ${data.invoice_no} retired` : g.invoice_no ? ` · ${g.invoice_no} ab free` : ''}`);
    if (done) done(data);
  };
})(window.PK);
