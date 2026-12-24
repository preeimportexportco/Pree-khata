/* =====================================================================
   Pree Khata — eway-bill.js
   E-Way Bills generated through the NIC E-Way Bill system via /api/eway
   (server holds the GSP + client E-Way API credentials — never the browser).
   - Groups bill rows of one WhatsApp bill (invoice_no) into one invoice
   - Highlights invoices above ₹50,000
   - Generate · Update vehicle (Part-B) · Cancel (within 24 h) · Printable slip
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num } = PK.u;
  const E = { from: null, to: null, only: true, status: 'all', q: '' };
  let modeInfo = null; // { mode: 'simulator'|'live', env }

  const VEHICLE_RE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2}|TM[A-Z0-9]{6,})$/;
  const normVehicle = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const active = (i) => i.eway_bill_no && i.eway_status !== 'CANCELLED';
  const modeBadge = (m) => (m === 'production' ? PK.badge('green', 'NIC LIVE') : m === 'sandbox' ? PK.badge('blue', 'GSP SANDBOX') : m === 'simulator' ? PK.badge('amber', 'SIMULATOR') : '');

  function toInvoices(rows) {
    const m = new Map();
    for (const b of rows) {
      const k = b.invoice_no ? `inv|${b.invoice_no}` : `${b.sale_date}|${b.whatsapp_message || b.id}|${b.party_name}`;
      const g = m.get(k) || { key: k, ids: [], rows: [], invoice_no: b.invoice_no, created_by_name: b.created_by_name, party_name: b.party_name, sale_date: b.sale_date, client_id: b.client_id, total: 0, gst: 0 };
      g.ids.push(b.id); g.rows.push(b);
      g.total += num(b.total_amount); g.gst += num(b.gst_amount);
      if (b.eway_bill_no) Object.assign(g, { eway_bill_no: b.eway_bill_no, eway_status: b.eway_status, eway_mode: b.eway_mode, eway_date: b.eway_date, eway_valid_upto: b.eway_valid_upto, vehicle_no: b.vehicle_no, transporter_name: b.transporter_name, transporter_id: b.transporter_id, distance_km: b.distance_km, eway_generated_by: b.eway_generated_by });
      m.set(k, g);
    }
    return [...m.values()];
  }

  /** "28/11/2026 10:30:00 AM" (NIC) → Date */
  function nicDate(s) {
    const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2})[:.](\d{2})[:.](\d{2})\s*(AM|PM)?/i);
    if (!m) return null;
    let h = Number(m[4]); if (m[7]) { const pm = m[7].toUpperCase() === 'PM'; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), h, Number(m[5]), Number(m[6]));
  }

  /** Used by the WhatsApp chat: loads one invoice of the active shop and opens "Generate E-Way Bill" in place. */
  PK.ewayFor = async (invoiceNo) => {
    const c = PK.client(); if (!c || !invoiceNo) return null;
    const rows = await PK.db.run(PK.sb.from('bills').select('*').eq('client_id', c.id).eq('invoice_no', invoiceNo));
    return toInvoices(rows)[0] || null;
  };
  PK.ewayGenerate = async (invoiceNo, onDone) => {
    const inv = await PK.ewayFor(invoiceNo);
    if (!inv) return PK.toast('Bill nahi mila', 'error');
    if (active(inv)) { PK.toast(`E-Way Bill ${inv.eway_bill_no} pehle se bana hai`); return showSlip(inv); }
    generateForm(inv, onDone);
  };
  PK.ewayActive = (inv) => active(inv);
  PK.EWB_PORTAL = 'https://ewaybillgst.gov.in/';

  PK.register('eway', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">Pehle ek client select kariye.</div>`; return; }
      if (!E.from) { E.to = PK.u.today(); E.from = PK.u.addDays(E.to, -29); }
      if (!modeInfo && PK.isAdmin()) PK.api('admin', { action: 'ewb_status' }).then((r) => { modeInfo = r; const el = root.querySelector('#ew-mode'); if (el) el.innerHTML = modeLine(); }).catch(() => {});
      const [gte, lt] = PK.dateBounds(E.from, E.to);
      const rows = await PK.db.all(() => PK.sb.from('bills').select('*').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date', { ascending: false }));
      const all = toInvoices(rows);
      const needs = all.filter((i) => i.total > PK.C.EWAY_LIMIT);
      const pending = needs.filter((i) => !active(i));
      const q = E.q.trim().toLowerCase();
      const list = all.filter((i) =>
        (!E.only || i.total > PK.C.EWAY_LIMIT) &&
        (E.status === 'all' || (E.status === 'pending' ? !active(i) : E.status === 'done' ? active(i) : i.eway_status === 'CANCELLED')) &&
        (!q || `${i.party_name} ${i.created_by_name || ''} ${i.invoice_no || ''} ${i.rows.map((r) => r.item_name).join(' ')} ${i.eway_bill_no || ''} ${i.vehicle_no || ''}`.toLowerCase().includes(q)));

      root.innerHTML = `
        <div class="space-y-4">
          <div><h1 class="font-head text-3xl font-extrabold leading-none">E-Way Bills</h1>
            <p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · ₹${nf(PK.C.EWAY_LIMIT)} se upar ke bills par E-Way Bill · seedha NIC system se</p>
            <div id="ew-mode" class="mt-1 text-sm">${modeLine()}</div></div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-slate-500">E-Way Bill chahiye</div><div class="font-head text-3xl font-extrabold">${nf(needs.length)}</div></div>
            <div class="${PK.cls.card} p-4 ${pending.length ? 'border-amber-300 bg-amber-50' : ''}"><div class="text-sm font-semibold text-slate-500">Pending</div><div class="font-head text-3xl font-extrabold ${pending.length ? 'text-amber-700' : 'text-emerald-700'}">${nf(pending.length)}</div><div class="text-xs text-slate-500">${rs(pending.reduce((s, i) => s + i.total, 0))} ka maal</div></div>
            <div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-slate-500">Generated</div><div class="font-head text-3xl font-extrabold text-emerald-700">${nf(needs.length - pending.length)}</div></div>
          </div>
          <form id="ef" class="${PK.cls.card} p-3 sm:p-4 grid gap-3 grid-cols-2 md:grid-cols-5 items-end">
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">From</span><input type="date" name="from" class="${PK.cls.input}" value="${esc(E.from)}"></label>
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">To</span><input type="date" name="to" class="${PK.cls.input}" value="${esc(E.to)}"></label>
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">Status</span><select name="status" class="${PK.cls.input}"><option value="all">All</option><option value="pending">Pending</option><option value="done">Generated</option><option value="cancelled">Cancelled</option></select></label>
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">Search</span><input name="q" class="${PK.cls.input}" placeholder="Party, invoice, vehicle" value="${esc(E.q)}"></label>
            <label class="flex items-center gap-2 min-h-[44px] col-span-2 md:col-span-1"><input type="checkbox" name="only" class="w-5 h-5 accent-blue-600" ${E.only ? 'checked' : ''}> <span class="text-sm font-semibold">Sirf ₹50,000+ bills</span></label>
          </form>
          <section class="${PK.cls.card} p-3 sm:p-5 overflow-x-auto">
            ${list.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">
              <th class="${PK.cls.th}">Date / Invoice</th><th class="${PK.cls.th}">Party</th><th class="${PK.cls.th}">Items</th><th class="${PK.cls.th} text-right">Invoice value</th><th class="${PK.cls.th}">E-Way status</th><th></th></tr></thead>
              <tbody>${list.map((i, idx) => {
                const big = i.total > PK.C.EWAY_LIMIT;
                const status = active(i)
                  ? `${PK.badge('green', 'Generated')} ${modeBadge(i.eway_mode)}<div class="text-xs mt-1 font-mono">${esc(i.eway_bill_no)}</div><div class="text-xs text-slate-500">${esc(i.vehicle_no || '')} · till ${esc(i.eway_valid_upto || '—')}</div>${i.eway_generated_by ? `<div class="text-xs text-slate-500">E-Way by: ${esc(i.eway_generated_by)}</div>` : ''}`
                  : i.eway_status === 'CANCELLED' ? `${PK.badge('gray', 'Cancelled')}<div class="text-xs mt-1 font-mono line-through">${esc(i.eway_bill_no)}</div>`
                  : big ? PK.badge('amber', 'E-Way Bill required') : PK.badge('gray', 'Not required');
                const acts = active(i)
                  ? `<button data-slip="${idx}" class="${PK.cls.btnSm} bg-ink text-white">View / Print</button><button data-veh="${idx}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 whitespace-nowrap">Change vehicle</button><button data-cancel="${idx}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Cancel</button>`
                  : `<button data-gen="${idx}" class="${PK.cls.btnSm} ${big ? 'bg-orange-500 text-white hover:bg-orange-600' : 'bg-slate-100 hover:bg-slate-200'} whitespace-nowrap">Generate E-Way Bill</button>`;
                return `<tr class="border-b border-slate-100 ${big && !active(i) ? 'bg-amber-50' : ''}">
                  <td class="${PK.cls.td} whitespace-nowrap">${esc(PK.u.fmtDate(i.sale_date))}<div class="text-xs text-slate-500 font-mono">${esc(i.invoice_no || '')}</div></td>
                  <td class="${PK.cls.td}"><b>${esc(i.party_name)}</b><div class="text-xs text-slate-500">Bill by: ${esc(i.created_by_name || '—')}</div></td>
                  <td class="${PK.cls.td}">${i.rows.map((r) => `${esc(PK.qtyU(r))} × ${esc(r.item_name)}`).join('<br>')}</td>
                  <td class="${PK.cls.td} text-right font-bold whitespace-nowrap">${rs(i.total)}</td>
                  <td class="${PK.cls.td}">${status}</td>
                  <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-2 flex-wrap">${acts}</div></td></tr>`;
              }).join('')}</tbody></table>`
            : `<p class="text-slate-500 py-10 text-center">${E.only ? 'Is date range mein ₹50,000 se upar ka koi bill nahi.' : 'Koi bill nahi mila.'}</p>`}
          </section>
        </div>`;

      const f = root.querySelector('#ef');
      f.elements.status.value = E.status;
      const apply = () => { E.from = f.elements.from.value || E.from; E.to = f.elements.to.value || E.to; if (E.from > E.to) [E.from, E.to] = [E.to, E.from]; E.status = f.elements.status.value; E.only = f.elements.only.checked; E.q = f.elements.q.value; PK.show('eway'); };
      f.elements.from.onchange = f.elements.to.onchange = f.elements.status.onchange = f.elements.only.onchange = apply;
      f.elements.q.oninput = PK.u.debounce(apply, 500);
      f.onsubmit = (e) => { e.preventDefault(); apply(); };
      const pick = (attr, fn) => root.querySelectorAll(`[data-${attr}]`).forEach((b) => (b.onclick = () => fn(list[Number(b.dataset[attr])])));
      pick('gen', generateForm); pick('slip', showSlip); pick('veh', vehicleForm); pick('cancel', cancelForm);
    },
  });

  function modeLine() {
    if (!modeInfo) return '';
    if (modeInfo.mode === 'live' && modeInfo.env === 'production') return `${PK.badge('green', 'NIC LIVE')} <span class="text-slate-500">Asli government E-Way Bills ban rahe hain</span>`;
    if (modeInfo.mode === 'live') return `${PK.badge('blue', 'GSP SANDBOX')} <span class="text-slate-500">Test E-Way Bills (valid nahi). Production ke liye EWB_ENV=production</span>`;
    return `${PK.badge('amber', 'SIMULATOR')} <span class="text-slate-500">Government ko kuch nahi bheja ja raha. GSP keys daal kar EWB_MODE=live kariye.</span>`;
  }

  /** Shows API errors; lists missing details with where to fix them. */
  function showApiError(el, e) {
    const missing = e.details && e.details.missing;
    el.innerHTML = missing
      ? `<div class="font-semibold mb-1">${esc(e.message)}:</div><ul class="list-disc pl-5 space-y-0.5">${missing.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
         <div class="mt-2 flex gap-2 flex-wrap"><button type="button" data-go="parties" class="${PK.cls.btnSm} bg-white border border-red-200">Parties kholo</button><button type="button" data-go="stock" class="${PK.cls.btnSm} bg-white border border-red-200">Stock (HSN) kholo</button></div>`
      : esc(e.message);
    el.classList.remove('hidden');
    el.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => { document.querySelector('.modal-wrap [data-close]')?.click(); PK.show(b.dataset.go); }));
  }

  function generateForm(inv, onDone) {
    const m = PK.modal({ title: 'Generate E-Way Bill', body: `
      <div class="bg-slate-50 rounded-lg p-3 text-sm mb-4">
        <div><b>${esc(inv.party_name)}</b> · ${esc(PK.u.fmtDate(inv.sale_date))} · <span class="font-mono">${esc(inv.invoice_no || '')}</span></div>
        <div>${inv.rows.map((r) => `${esc(PK.qtyU(r))} × ${esc(r.item_name)}`).join(', ')}</div>
        <div class="font-bold mt-1">Invoice value: ${rs(inv.total)}</div>
      </div>
      <form class="space-y-3" novalidate>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Vehicle No. / Gaadi number</span>
          <input name="vehicle" required class="${PK.cls.input} uppercase" placeholder="UP14AB1234"></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Transporter Name</span><input name="transporter" class="${PK.cls.input}" placeholder="Optional"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Transporter ID</span><input name="tid" maxlength="15" class="${PK.cls.input} uppercase font-mono" placeholder="Optional (15)"></label>
        </div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Distance (km)</span>
          <input name="km" type="number" min="0" max="4000" class="${PK.cls.input}" value="0">
          <span class="text-xs text-slate-500">0 likhein to NIC dono pincode se khud distance nikalega</span></label>
        <div data-err class="text-sm text-red-700 bg-red-50 rounded-lg p-3 hidden" role="alert"></div>
        <button class="${PK.cls.btn} w-full bg-orange-500 text-white hover:bg-orange-600">Generate E-Way Bill</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const vehicle = normVehicle(f.elements.vehicle.value);
      if (!VEHICLE_RE.test(vehicle)) { err.textContent = 'Vehicle number sahi nahi (e.g. UP14AB1234)'; err.classList.remove('hidden'); return; }
      err.classList.add('hidden');
      const btn = f.querySelector('button:last-of-type'); btn.disabled = true; btn.textContent = 'NIC se E-Way Bill ban raha hai…';
      try {
        const r = await PK.api('eway', { action: 'generate', bill_ids: inv.ids, vehicle_no: vehicle, transporter_name: f.elements.transporter.value.trim(), transporter_id: f.elements.tid.value.trim(), distance_km: num(f.elements.km.value) });
        Object.assign(inv, r);
        m.close();
        PK.toast(`E-Way Bill ${r.eway_bill_no} ban gaya`);
        if (onDone) { onDone(inv); showSlip(inv); return; }   // opened from the chat: stay on the chat screen
        await PK.show('eway');
        showSlip(inv);
      } catch (x) {
        showApiError(err, x);
        btn.disabled = false; btn.textContent = 'Generate E-Way Bill';
      }
    };
  }

  function vehicleForm(inv) {
    const m = PK.modal({ title: `Change vehicle – ${inv.eway_bill_no}`, body: `
      <form class="space-y-3" novalidate>
        <p class="text-sm text-slate-600">Abhi gaadi: <b>${esc(inv.vehicle_no || '—')}</b></p>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">New vehicle no.</span><input name="vehicle" required class="${PK.cls.input} uppercase"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Reason</span><select name="reason" class="${PK.cls.input}">
          <option value="1">Gaadi kharab (Break down)</option><option value="2">Transhipment</option><option value="3">Others</option><option value="4">First time</option></select></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Remark</span><input name="remark" maxlength="50" class="${PK.cls.input}" value="Vehicle changed"></label>
        <div data-err class="text-sm text-red-700 bg-red-50 rounded-lg p-3 hidden"></div>
        <button class="${PK.cls.btn} w-full bg-ink text-white">Update Part-B</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const vehicle = normVehicle(f.elements.vehicle.value);
      if (!VEHICLE_RE.test(vehicle)) { err.textContent = 'Vehicle number sahi nahi'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button'); btn.disabled = true;
      try {
        await PK.api('eway', { action: 'update_vehicle', bill_ids: inv.ids, vehicle_no: vehicle, reason_code: f.elements.reason.value, reason_remark: f.elements.remark.value });
        m.close(); PK.toast('Vehicle update ho gaya'); PK.show('eway');
      } catch (x) { showApiError(err, x); btn.disabled = false; }
    };
  }

  function cancelForm(inv) {
    const gen = nicDate(inv.eway_date);
    const late = gen && Date.now() - gen.getTime() > 24 * 3600e3;
    const m = PK.modal({ title: `Cancel E-Way Bill ${inv.eway_bill_no}`, body: `
      <form class="space-y-3">
        ${late ? '<p class="text-sm bg-amber-50 text-amber-800 rounded-lg p-3">24 ghante se zyada ho gaye — NIC cancel mana kar sakta hai.</p>' : '<p class="text-sm text-slate-600">E-Way Bill generate hone ke 24 ghante ke andar hi cancel ho sakta hai. Yeh wapas nahi hoga.</p>'}
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Reason</span><select name="reason" class="${PK.cls.input}">
          <option value="1">Duplicate</option><option value="2">Order cancelled</option><option value="3" selected>Data entry mistake</option><option value="4">Others</option></select></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Remark</span><input name="remark" maxlength="50" class="${PK.cls.input}" value="Cancelled"></label>
        <div data-err class="text-sm text-red-700 bg-red-50 rounded-lg p-3 hidden"></div>
        <button class="${PK.cls.btn} w-full bg-red-600 text-white hover:bg-red-700">Haan, cancel kariye</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f.querySelector('button'); btn.disabled = true;
      try { await PK.api('eway', { action: 'cancel', bill_ids: inv.ids, reason_code: f.elements.reason.value, reason_remark: f.elements.remark.value }); m.close(); PK.toast('E-Way Bill cancel ho gaya'); PK.show('eway'); }
      catch (x) { showApiError(err, x); btn.disabled = false; }
    };
  }

  function showSlip(inv) {
    const c = PK.state.clients.find((x) => String(x.id) === String(inv.client_id)) || PK.client() || {};
    const party = PK.state.parties.find((p) => p.name === inv.party_name) || {};
    const pretty = String(inv.eway_bill_no).replace(/(\d{4})(?=\d)/g, '$1 ');
    const test = inv.eway_mode !== 'production';
    const m = PK.modal({ title: 'E-Way Bill', wide: true, body: `
      <div class="print-area border-2 border-slate-800 rounded-xl p-4 sm:p-6 text-[15px]">
        <div class="flex flex-wrap justify-between gap-3 border-b-2 border-slate-800 pb-3">
          <div class="flex items-center gap-3">${PK.logoHTML(c, 52)}<div><div class="font-head text-2xl font-extrabold leading-tight">${esc(c.business_name)}</div><div class="text-sm text-slate-600 font-mono">GSTIN ${esc(c.gstin || '—')}</div></div></div>
          <div class="text-right"><div class="font-head text-lg font-bold uppercase">E-Way Bill</div>
            ${test ? `<div class="text-xs font-bold text-red-700 uppercase">${inv.eway_mode === 'sandbox' ? 'GSP sandbox – test only, not valid' : 'Simulator – not sent to NIC, not valid'}</div>` : '<div class="text-xs text-slate-500">Generated on NIC E-Way Bill system</div>'}</div>
        </div>
        <div class="grid sm:grid-cols-3 gap-4 py-4">
          <div><div class="text-xs text-slate-500">E-Way Bill No.</div><div class="font-mono text-2xl font-bold tracking-wider">${esc(pretty)}</div></div>
          <div><div class="text-xs text-slate-500">Generated</div><div class="font-semibold">${esc(inv.eway_date || '—')}</div></div>
          <div><div class="text-xs text-slate-500">Valid upto</div><div class="font-semibold">${esc(inv.eway_valid_upto || '—')}</div></div>
        </div>
        <h3 class="font-head font-bold uppercase text-sm text-slate-500 mt-1">Part A</h3>
        <table class="w-full text-sm mb-4"><tbody>
          ${[['From (Supplier)', `${c.business_name || ''} · ${[c.place, c.pincode].filter(Boolean).join(' ')}`], ['To (Recipient)', `${inv.party_name}${party.gstin ? ' · ' + party.gstin : ' · URP'} · ${[party.place, party.pincode].filter(Boolean).join(' ')}`],
             ['Document', `${inv.invoice_no || '—'} · ${PK.u.fmtDate(inv.sale_date)}`], ['Value of goods', rs(inv.total)], ['Tax in invoice', rs(inv.gst)], ['Approx. distance', `${nf(inv.distance_km)} km`], ['Bill generated by', inv.created_by_name || '—'], ['E-Way generated by', inv.eway_generated_by || '—']]
            .map(([k, v]) => `<tr class="border-b border-slate-200"><td class="py-1.5 pr-3 text-slate-500 w-44">${esc(k)}</td><td class="py-1.5 font-semibold">${esc(v)}</td></tr>`).join('')}
        </tbody></table>
        <h3 class="font-head font-bold uppercase text-sm text-slate-500">Part B</h3>
        <table class="w-full text-sm mb-4"><tbody>
          ${[['Mode', 'Road'], ['Vehicle No.', inv.vehicle_no], ['Transporter', [inv.transporter_name, inv.transporter_id].filter(Boolean).join(' · ') || '—']]
            .map(([k, v]) => `<tr class="border-b border-slate-200"><td class="py-1.5 pr-3 text-slate-500 w-44">${esc(k)}</td><td class="py-1.5 font-semibold">${esc(v)}</td></tr>`).join('')}
        </tbody></table>
        <table class="w-full text-sm"><thead><tr class="bg-slate-100"><th class="p-2 text-left">Item</th><th class="p-2 text-right">Qty</th><th class="p-2 text-right">Value</th></tr></thead>
          <tbody>${inv.rows.map((r) => `<tr class="border-b border-slate-100"><td class="p-2">${esc(r.item_name)}</td><td class="p-2 text-right whitespace-nowrap">${esc(PK.qtyU(r))}</td><td class="p-2 text-right">${rs(r.total_amount)}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="flex gap-2 mt-4 no-print flex-wrap"><button data-print class="${PK.cls.btn} bg-ink text-white hover:bg-slate-700">Print</button>
        ${party.phone ? `<a class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" target="_blank" rel="noopener" href="https://wa.me/91${esc(String(party.phone).replace(/\D/g, '').slice(-10))}?text=${encodeURIComponent(`E-Way Bill: ${inv.eway_bill_no}\nVehicle: ${inv.vehicle_no}\nValid upto: ${inv.eway_valid_upto}\n${c.business_name}`)}">Send on WhatsApp</a>` : ''}</div>` });
    m.el.querySelector('[data-print]').onclick = () => window.print();
  }
})(window.PK);
