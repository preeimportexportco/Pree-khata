/* =====================================================================
   Pree Khata — eway-bill.js
   - Groups bill rows saved from one WhatsApp message into one invoice
   - Highlights invoices above ₹50,000 (E-Way Bill threshold)
   - Form: Vehicle No, Transporter, Distance → 12-digit reference no. → UPDATE bills
   - Printable E-Way slip
   NOTE: the 12-digit number made here is an INTERNAL reference. A legally valid
   E-Way Bill must be generated on ewaybillgst.gov.in or through a GSP/NIC API —
   plug that API into generateNumber() when you have access.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num } = PK.u;
  const E = { from: null, to: null, only: true, status: 'all', q: '' };

  /** Replace this with a real NIC / GSP API call when available. */
  async function generateNumber() {
    let s = String(1 + Math.floor(Math.random() * 9));
    const buf = new Uint32Array(11);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    for (const n of buf) s += String(n % 10);
    return s; // 12 digits
  }

  const normVehicle = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const VEHICLE_RE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2}|TMP?[A-Z0-9]{4,})$/;
  const validityDays = (km) => Math.max(1, Math.ceil(num(km) / 200)); // regular cargo: 1 day per 200 km

  function toInvoices(rows) {
    const m = new Map();
    for (const b of rows) {
      const k = `${b.client_id}|${b.sale_date}|${b.whatsapp_message || b.id}|${b.party_name}`;
      const g = m.get(k) || { key: k, ids: [], rows: [], party_name: b.party_name, sale_date: b.sale_date, client_id: b.client_id, total: 0, gst: 0, eway_bill_no: null, vehicle_no: null, transporter_name: null, distance_km: null, whatsapp_message: b.whatsapp_message };
      g.ids.push(b.id); g.rows.push(b);
      g.total += num(b.total_amount); g.gst += num(b.gst_amount);
      if (b.eway_bill_no) Object.assign(g, { eway_bill_no: b.eway_bill_no, vehicle_no: b.vehicle_no, transporter_name: b.transporter_name, distance_km: b.distance_km });
      m.set(k, g);
    }
    return [...m.values()];
  }

  PK.register('eway', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">Pehle ek client select kariye.</div>`; return; }
      if (!E.from) { E.to = PK.u.today(); E.from = PK.u.addDays(E.to, -29); }
      const [gte, lt] = PK.dateBounds(E.from, E.to);
      const rows = await PK.db.all(() => PK.sb.from('bills').select('*').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date', { ascending: false }));
      const all = toInvoices(rows);
      const needs = all.filter((i) => i.total > PK.C.EWAY_LIMIT);
      const pending = needs.filter((i) => !i.eway_bill_no);
      const q = E.q.trim().toLowerCase();
      const list = all.filter((i) =>
        (!E.only || i.total > PK.C.EWAY_LIMIT) &&
        (E.status === 'all' || (E.status === 'pending' ? !i.eway_bill_no : !!i.eway_bill_no)) &&
        (!q || `${i.party_name} ${i.rows.map((r) => r.item_name).join(' ')} ${i.eway_bill_no || ''} ${i.vehicle_no || ''}`.toLowerCase().includes(q)));

      root.innerHTML = `
        <div class="space-y-4">
          <div><h1 class="font-head text-3xl font-extrabold leading-none">E-Way Bills</h1>
            <p class="text-sm text-stone-500 mt-1">${esc(c.business_name)} · ₹${nf(PK.C.EWAY_LIMIT)} se upar ke bills par E-Way Bill chahiye</p></div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-stone-500">E-Way Bill chahiye</div><div class="font-head text-3xl font-extrabold">${nf(needs.length)}</div></div>
            <div class="${PK.cls.card} p-4 ${pending.length ? 'border-amber-300 bg-amber-50' : ''}"><div class="text-sm font-semibold text-stone-500">Pending</div><div class="font-head text-3xl font-extrabold ${pending.length ? 'text-amber-700' : 'text-emerald-700'}">${nf(pending.length)}</div><div class="text-xs text-stone-500">${rs(pending.reduce((s, i) => s + i.total, 0))} ka maal</div></div>
            <div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-stone-500">Generated</div><div class="font-head text-3xl font-extrabold text-emerald-700">${nf(needs.length - pending.length)}</div></div>
          </div>
          <form id="ef" class="${PK.cls.card} p-3 sm:p-4 grid gap-3 grid-cols-2 md:grid-cols-5 items-end">
            <label><span class="block text-xs font-semibold text-stone-500 mb-1">From</span><input type="date" name="from" class="${PK.cls.input}" value="${esc(E.from)}"></label>
            <label><span class="block text-xs font-semibold text-stone-500 mb-1">To</span><input type="date" name="to" class="${PK.cls.input}" value="${esc(E.to)}"></label>
            <label><span class="block text-xs font-semibold text-stone-500 mb-1">Status</span><select name="status" class="${PK.cls.input}"><option value="all">All</option><option value="pending">Pending</option><option value="done">Generated</option></select></label>
            <label><span class="block text-xs font-semibold text-stone-500 mb-1">Search</span><input name="q" class="${PK.cls.input}" placeholder="Party, item, vehicle" value="${esc(E.q)}"></label>
            <label class="flex items-center gap-2 min-h-[44px] col-span-2 md:col-span-1"><input type="checkbox" name="only" class="w-5 h-5 accent-emerald-700" ${E.only ? 'checked' : ''}> <span class="text-sm font-semibold">Sirf ₹50,000+ bills</span></label>
          </form>
          <section class="${PK.cls.card} p-3 sm:p-5 overflow-x-auto">
            ${list.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-stone-200">
              <th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">Party</th><th class="${PK.cls.th}">Items</th><th class="${PK.cls.th} text-right">Invoice value</th><th class="${PK.cls.th}">E-Way status</th><th></th></tr></thead>
              <tbody>${list.map((i, idx) => {
                const big = i.total > PK.C.EWAY_LIMIT;
                return `<tr class="border-b border-stone-100 ${big && !i.eway_bill_no ? 'bg-amber-50' : ''}">
                  <td class="${PK.cls.td} whitespace-nowrap">${esc(PK.u.fmtDate(i.sale_date))}</td>
                  <td class="${PK.cls.td} font-semibold">${esc(i.party_name)}</td>
                  <td class="${PK.cls.td}">${i.rows.map((r) => `${nf(r.qty)} × ${esc(r.item_name)}`).join('<br>')}</td>
                  <td class="${PK.cls.td} text-right font-bold whitespace-nowrap">${rs(i.total)}</td>
                  <td class="${PK.cls.td}">${i.eway_bill_no ? `${PK.badge('green', 'Generated')}<div class="text-xs mt-1 font-mono">${esc(i.eway_bill_no)}</div><div class="text-xs text-stone-500">${esc(i.vehicle_no || '')}</div>` : big ? PK.badge('amber', 'E-Way Bill required') : PK.badge('gray', 'Not required')}</td>
                  <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-2 flex-wrap">
                    ${i.eway_bill_no ? `<button data-slip="${idx}" class="${PK.cls.btnSm} bg-ink text-white">View / Print Slip</button><button data-gen="${idx}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Update vehicle</button>`
                      : `<button data-gen="${idx}" class="${PK.cls.btnSm} ${big ? 'bg-orange-500 text-white hover:bg-orange-600' : 'bg-stone-100 hover:bg-stone-200'} whitespace-nowrap">Generate E-Way Bill</button>`}
                  </div></td></tr>`;
              }).join('')}</tbody></table>`
            : `<p class="text-stone-500 py-10 text-center">${E.only ? 'Is date range mein ₹50,000 se upar ka koi bill nahi.' : 'Koi bill nahi mila.'}</p>`}
          </section>
        </div>`;

      const f = root.querySelector('#ef');
      f.elements.status.value = E.status;
      const apply = () => { E.from = f.elements.from.value || E.from; E.to = f.elements.to.value || E.to; if (E.from > E.to) [E.from, E.to] = [E.to, E.from]; E.status = f.elements.status.value; E.only = f.elements.only.checked; E.q = f.elements.q.value; PK.show('eway'); };
      f.elements.from.onchange = f.elements.to.onchange = f.elements.status.onchange = f.elements.only.onchange = apply;
      f.elements.q.oninput = PK.u.debounce(apply, 500);
      f.onsubmit = (e) => { e.preventDefault(); apply(); };
      root.querySelectorAll('[data-gen]').forEach((b) => (b.onclick = () => openForm(list[Number(b.dataset.gen)])));
      root.querySelectorAll('[data-slip]').forEach((b) => (b.onclick = () => showSlip(list[Number(b.dataset.slip)])));
    },
  });

  function openForm(inv) {
    const update = !!inv.eway_bill_no;
    const m = PK.modal({ title: update ? 'Update Vehicle (Part-B)' : 'Generate E-Way Bill', body: `
      <div class="bg-stone-50 rounded-lg p-3 text-sm mb-4">
        <div><b>${esc(inv.party_name)}</b> · ${esc(PK.u.fmtDate(inv.sale_date))}</div>
        <div>${inv.rows.map((r) => `${nf(r.qty)} × ${esc(r.item_name)}`).join(', ')}</div>
        <div class="font-bold mt-1">Invoice value: ${rs(inv.total)}</div>
      </div>
      <form class="space-y-3" novalidate>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Vehicle No. / Gaadi number</span>
          <input name="vehicle" required class="${PK.cls.input} uppercase" placeholder="UP14AB1234" value="${esc(inv.vehicle_no || '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Transporter Name</span>
          <input name="transporter" required class="${PK.cls.input}" placeholder="e.g. Shree Ram Transport" value="${esc(inv.transporter_name || '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Distance (km)</span>
          <input name="km" type="number" min="1" max="4000" required class="${PK.cls.input}" value="${inv.distance_km ? esc(inv.distance_km) : ''}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <p data-valid class="text-xs text-stone-500"></p>
        <button class="${PK.cls.btn} w-full bg-orange-500 text-white hover:bg-orange-600">${update ? 'Save vehicle update' : 'Generate & Save'}</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]'), vEl = m.el.querySelector('[data-valid]');
    const showValid = () => { const k = num(f.elements.km.value); vEl.textContent = k > 0 ? `Validity: ${validityDays(k)} din (1 din per 200 km, regular cargo)` : ''; };
    f.elements.km.oninput = showValid; showValid();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const vehicle = normVehicle(f.elements.vehicle.value), transporter = f.elements.transporter.value.trim(), km = num(f.elements.km.value);
      const problems = [];
      if (!VEHICLE_RE.test(vehicle)) problems.push('Vehicle number sahi nahi (e.g. UP14AB1234)');
      if (transporter.length < 2) problems.push('Transporter ka naam likhiye');
      if (!(km >= 1 && km <= 4000)) problems.push('Distance 1–4000 km ke beech hona chahiye');
      if (problems.length) { err.textContent = problems.join(' · '); err.classList.remove('hidden'); return; }
      err.classList.add('hidden');
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const no = inv.eway_bill_no || await generateNumber();
        const patch = { eway_bill_no: no, vehicle_no: vehicle, transporter_name: transporter, distance_km: km };
        const upd = await PK.db.run(PK.sb.from('bills').update(patch).in('id', inv.ids).select('id'));
        if (!upd.length) throw new Error('Update blocked — check the RLS UPDATE policy on bills');
        Object.assign(inv, patch);
        m.close();
        PK.toast(update ? 'Vehicle update ho gaya' : `E-Way ref ${no} save ho gaya`);
        await PK.show('eway');
        showSlip(inv);
      } catch (e2) {
        err.textContent = e2.message || String(e2); err.classList.remove('hidden');
        btn.disabled = false; btn.textContent = update ? 'Save vehicle update' : 'Generate & Save';
      }
    };
  }

  function showSlip(inv) {
    const c = PK.state.clients.find((x) => String(x.id) === String(inv.client_id)) || PK.client() || {};
    const days = validityDays(inv.distance_km);
    const start = new Date();
    const until = new Date(start); until.setDate(until.getDate() + days); until.setHours(23, 59, 0, 0);
    const pretty = String(inv.eway_bill_no).replace(/(\d{4})(?=\d)/g, '$1 ');
    const m = PK.modal({ title: 'E-Way Bill Slip', wide: true, body: `
      <div class="print-area border-2 border-stone-800 rounded-xl p-4 sm:p-6 text-[15px]">
        <div class="flex flex-wrap justify-between gap-3 border-b-2 border-stone-800 pb-3">
          <div class="flex items-center gap-3">${PK.logoHTML(c, 52)}<div><div class="font-head text-2xl font-extrabold leading-tight">${esc(c.business_name)}</div><div class="text-sm text-stone-600">${esc(c.owner_name || '')}</div></div></div>
          <div class="text-right"><div class="font-head text-lg font-bold uppercase">E-Way Bill Slip</div><div class="text-xs font-bold text-red-700 uppercase">Internal reference – not a govt. e-way bill</div></div>
        </div>
        <div class="grid sm:grid-cols-2 gap-4 py-4">
          <div><div class="text-xs text-stone-500">Reference E-Way Bill No.</div><div class="font-mono text-2xl font-bold tracking-wider">${esc(pretty)}</div></div>
          <div><div class="text-xs text-stone-500">Valid till (approx.)</div><div class="font-semibold">${esc(until.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }))} · ${days} day(s)</div></div>
        </div>
        <table class="w-full text-sm mb-4"><tbody>
          ${[['Supplier', c.business_name], ['Recipient / Party', inv.party_name], ['Invoice date', PK.u.fmtDate(inv.sale_date)], ['Invoice value', rs(inv.total)], ['GST in invoice', rs(inv.gst)], ['Vehicle No.', inv.vehicle_no], ['Transporter', inv.transporter_name], ['Approx. distance', `${nf(inv.distance_km)} km`]]
            .map(([k, v]) => `<tr class="border-b border-stone-200"><td class="py-1.5 pr-3 text-stone-500 w-44">${esc(k)}</td><td class="py-1.5 font-semibold">${esc(v)}</td></tr>`).join('')}
        </tbody></table>
        <table class="w-full text-sm"><thead><tr class="bg-stone-100"><th class="p-2 text-left">Item</th><th class="p-2 text-right">Qty</th><th class="p-2 text-right">Value</th></tr></thead>
          <tbody>${inv.rows.map((r) => `<tr class="border-b border-stone-100"><td class="p-2">${esc(r.item_name)}</td><td class="p-2 text-right">${nf(r.qty)}</td><td class="p-2 text-right">${rs(r.total_amount)}</td></tr>`).join('')}</tbody></table>
        <p class="mt-4 text-xs text-stone-500">This slip is an internal dispatch record from Pree Khata. Before moving goods, generate the official E-Way Bill on ewaybillgst.gov.in (or via your GSP) and carry that document.</p>
      </div>
      <div class="flex gap-2 mt-4 no-print"><button data-print class="${PK.cls.btn} bg-ink text-white hover:bg-stone-700">Print Slip</button>
        <a class="${PK.cls.btn} bg-stone-100 hover:bg-stone-200" href="https://ewaybillgst.gov.in" target="_blank" rel="noopener">Open ewaybillgst.gov.in</a></div>` });
    m.el.querySelector('[data-print]').onclick = () => window.print();
  }
})(window.PK);
