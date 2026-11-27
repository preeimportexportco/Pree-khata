/* =====================================================================
   Pree Khata — reports.js
   1) Reports: Warehouse-wise Sales · Day-wise Sales · Client-wise Sales · Warehouse-wise Stock
      Global filters (Client, Warehouse, Date range, Party/Item search) + per-table search, sort, CSV.
   2) Stock & Warehouses: add warehouse, add/edit item, "+ Maal aaya" restock.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;

  /* ---------- Reusable table: per-table search + sortable columns + CSV ---------- */
  function dataTable(el, { id, cols, rows, empty = 'Koi data nahi mila.', footer = null, csvName = 'report.csv' }) {
    const st = dataTable.state[id] = dataTable.state[id] || { q: '', sort: null, dir: -1 };
    function draw() {
      const q = st.q.trim().toLowerCase();
      let r = rows.filter((row) => !q || cols.some((c) => String(c.text ? c.text(row) : row[c.key] ?? '').toLowerCase().includes(q)));
      if (st.sort) {
        const c = cols.find((x) => x.key === st.sort);
        const val = (row) => (c.sortVal ? c.sortVal(row) : row[c.key]);
        r = [...r].sort((a, b) => { const A = val(a), B = val(b); return (typeof A === 'number' && typeof B === 'number' ? A - B : String(A).localeCompare(String(B))) * st.dir; });
      }
      el.querySelector('[data-tb]').innerHTML = r.length
        ? `<table class="w-full text-sm"><thead><tr class="border-b border-stone-200">${cols.map((c) => `<th class="${PK.cls.th} ${c.num ? 'text-right' : ''}"><button data-sort="${esc(c.key)}" class="hover:text-ink">${esc(c.label)}${st.sort === c.key ? (st.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead>
           <tbody>${r.map((row) => `<tr class="border-b border-stone-100 ${row._rowCls || ''}">${cols.map((c) => `<td class="${PK.cls.td} ${c.num ? 'text-right whitespace-nowrap' : ''} ${c.cls || ''}">${c.html ? c.html(row) : esc(c.fmt ? c.fmt(row[c.key], row) : row[c.key])}</td>`).join('')}</tr>`).join('')}</tbody>
           ${footer ? `<tfoot><tr class="border-t-2 border-stone-800 font-bold">${cols.map((c) => `<td class="${PK.cls.td} ${c.num ? 'text-right whitespace-nowrap' : ''}">${footer(r)[c.key] ?? ''}</td>`).join('')}</tr></tfoot>` : ''}</table>`
        : `<p class="text-stone-500 py-8 text-center">${esc(empty)}</p>`;
      el.querySelectorAll('[data-sort]').forEach((b) => (b.onclick = () => { st.dir = st.sort === b.dataset.sort ? -st.dir : -1; st.sort = b.dataset.sort; draw(); }));
      el._visible = r;
    }
    el.innerHTML = `<div class="flex flex-wrap gap-2 justify-between mb-3">
        <input data-tq class="${PK.cls.input} !h-10 max-w-xs" placeholder="Is table mein search…" value="${esc(st.q)}">
        <button data-csv class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Export CSV</button>
      </div><div data-tb class="overflow-x-auto"></div>`;
    el.querySelector('[data-tq]').oninput = PK.u.debounce((e) => { st.q = e.target.value; draw(); }, 150);
    el.querySelector('[data-csv]').onclick = () => PK.u.downloadCSV(csvName, cols.map((c) => ({ label: c.label, csv: (row) => (c.csv ? c.csv(row) : c.text ? c.text(row) : row[c.key]) })), el._visible || rows);
    draw();
  }
  dataTable.state = {};
  PK.dataTable = dataTable;

  /* ---------- Reports ---------- */
  const F = { client: null, warehouse: 'all', from: null, to: null, q: '', tab: 'wh' };
  let allWarehouses = null;

  async function fetchBills() {
    const [gte, lt] = PK.dateBounds(F.from, F.to);
    const rows = await PK.db.all(() => {
      let q = PK.sb.from('bills').select('id,client_id,warehouse_id,party_name,item_name,qty,rate,gst_amount,total_amount,sale_date,eway_bill_no,whatsapp_message').gte('sale_date', gte).lt('sale_date', lt);
      if (F.client !== 'all') q = q.eq('client_id', F.client);
      if (F.warehouse !== 'all') q = q.eq('warehouse_id', F.warehouse);
      return q.order('sale_date', { ascending: false });
    });
    const s = F.q.trim().toLowerCase();
    return s ? rows.filter((b) => `${b.party_name} ${b.item_name}`.toLowerCase().includes(s)) : rows;
  }
  async function fetchItems() {
    const rows = await PK.db.all(() => {
      let q = PK.sb.from('items').select('*');
      if (F.client !== 'all') q = q.eq('client_id', F.client);
      if (F.warehouse !== 'all') q = q.eq('warehouse_id', F.warehouse);
      return q.order('name');
    });
    const s = F.q.trim().toLowerCase();
    return s ? rows.filter((i) => String(i.name).toLowerCase().includes(s)) : rows;
  }
  const clientName = (id) => (PK.state.clients.find((c) => String(c.id) === String(id)) || {}).business_name || '—';
  const whName = (id) => PK.whName(id, allWarehouses || []);

  function group(rows, keyFn, labelFn) {
    const m = new Map();
    for (const b of rows) {
      const k = String(keyFn(b));
      const g = m.get(k) || { key: k, label: labelFn(b), bills: 0, qty: 0, taxable: 0, gst: 0, total: 0, parties: new Set() };
      const t = num(b.total_amount), gst = num(b.gst_amount);
      g.bills++; g.qty += num(b.qty); g.total += t; g.gst += gst; g.taxable += t - gst; g.parties.add(b.party_name);
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, parties: g.parties.size, taxable: r2(g.taxable), gst: r2(g.gst), total: r2(g.total) }));
  }
  const money = (key, label) => ({ key, label, num: true, fmt: (v) => rs(v), sortVal: (r) => num(r[key]), csv: (r) => r2(r[key]) });
  const sumFooter = (keys) => (r) => Object.fromEntries(keys.map((k) => [k, k === 'bills' || k === 'parties' ? nf(r.reduce((s, x) => s + num(x[k]), 0)) : rs(r.reduce((s, x) => s + num(x[k]), 0))]));

  PK.register('reports', {
    async render(root) {
      if (!F.from) { F.to = PK.u.today(); F.from = PK.u.addDays(F.to, -29); }
      if (F.client === null) F.client = PK.state.clientId ? String(PK.state.clientId) : 'all';
      if (!allWarehouses) allWarehouses = await PK.db.all(() => PK.sb.from('warehouses').select('id,client_id,name,location').order('name'));
      const whOpts = allWarehouses.filter((w) => F.client === 'all' || String(w.client_id) === F.client);
      if (F.warehouse !== 'all' && !whOpts.some((w) => String(w.id) === F.warehouse)) F.warehouse = 'all';

      const TABS = [['wh', 'Warehouse-wise Sales'], ['day', 'Day-wise Sales'], ['client', 'Client-wise Sales'], ['stock', 'Warehouse-wise Stock']];
      root.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl font-extrabold leading-none">Reports</h1><p class="text-sm text-stone-500 mt-1">Bikri aur stock ki report — filter lagaiye, CSV nikaliye</p></div>
          </div>
          <form id="rf" class="${PK.cls.card} p-3 sm:p-4 grid gap-3 grid-cols-2 md:grid-cols-6 items-end">
            <label class="col-span-2 md:col-span-1"><span class="block text-xs font-semibold text-stone-500 mb-1">Client</span>
              <select name="client" class="${PK.cls.input}"><option value="all">All clients</option>${PK.state.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.business_name)}</option>`).join('')}</select></label>
            <label class="col-span-2 md:col-span-1"><span class="block text-xs font-semibold text-stone-500 mb-1">Warehouse / Godown</span>
              <select name="warehouse" class="${PK.cls.input}"><option value="all">All warehouses</option>${whOpts.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}${F.client === 'all' ? ' · ' + esc(clientName(w.client_id)) : ''}</option>`).join('')}</select></label>
            <label><span class="block text-xs font-semibold text-stone-500 mb-1">From</span><input type="date" name="from" class="${PK.cls.input}" value="${esc(F.from)}"></label>
            <label><span class="block text-xs font-semibold text-stone-500 mb-1">To</span><input type="date" name="to" class="${PK.cls.input}" value="${esc(F.to)}"></label>
            <label class="col-span-2 md:col-span-1"><span class="block text-xs font-semibold text-stone-500 mb-1">Party / Item search</span><input name="q" class="${PK.cls.input}" placeholder="e.g. Ramesh, cement" value="${esc(F.q)}"></label>
            <div class="col-span-2 md:col-span-1 flex gap-2 flex-wrap">
              ${[['Aaj', 0], ['7d', 6], ['30d', 29], ['FY', 'fy']].map(([l, d]) => `<button type="button" data-range="${d}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">${l}</button>`).join('')}
            </div>
          </form>
          <div id="r-kpis" class="grid grid-cols-2 md:grid-cols-4 gap-3"></div>
          <section class="${PK.cls.card}">
            <div class="flex overflow-x-auto border-b border-stone-200" role="tablist">
              ${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${F.tab === k}" class="flex-none px-4 min-h-[50px] font-head font-bold border-b-4 whitespace-nowrap ${F.tab === k ? 'border-wa text-wa-dark' : 'border-transparent text-stone-500 hover:text-ink'}">${l}</button>`).join('')}
            </div>
            <div id="r-body" class="p-3 sm:p-5 text-stone-400">Loading…</div>
          </section>
        </div>`;

      const form = root.querySelector('#rf');
      form.elements.client.value = F.client; form.elements.warehouse.value = F.warehouse;
      const apply = () => {
        const prevClient = F.client;
        F.client = form.elements.client.value; F.warehouse = F.client !== prevClient ? 'all' : form.elements.warehouse.value;
        F.from = form.elements.from.value || F.from; F.to = form.elements.to.value || F.to; F.q = form.elements.q.value;
        if (F.from > F.to) [F.from, F.to] = [F.to, F.from];
        PK.show('reports');
      };
      form.elements.client.onchange = apply; form.elements.warehouse.onchange = apply; form.elements.from.onchange = apply; form.elements.to.onchange = apply;
      form.elements.q.oninput = PK.u.debounce(apply, 500);
      form.onsubmit = (e) => { e.preventDefault(); apply(); };
      form.querySelectorAll('[data-range]').forEach((b) => (b.onclick = () => {
        const t = PK.u.today(); F.to = t;
        if (b.dataset.range === 'fy') { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; F.from = `${y}-04-01`; }
        else F.from = PK.u.addDays(t, -Number(b.dataset.range));
        PK.show('reports');
      }));
      root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { F.tab = b.dataset.tab; PK.show('reports'); }));

      const body = root.querySelector('#r-body');
      body.classList.remove('text-stone-400');
      const kpi = (l, v, s = '') => `<div class="${PK.cls.card} p-4"><div class="text-xs font-semibold text-stone-500">${l}</div><div class="font-head font-extrabold text-2xl mt-1 whitespace-nowrap">${v}</div><div class="text-xs text-stone-500">${s}</div></div>`;

      if (F.tab === 'stock') {
        const items = await fetchItems();
        const value = items.reduce((s, i) => s + num(i.stock) * num(i.rate), 0);
        const low = items.filter((i) => num(i.stock) < PK.C.LOW_STOCK).length;
        root.querySelector('#r-kpis').innerHTML = kpi('Items', nf(items.length)) + kpi('Stock value (at rate)', rs(value)) + kpi('Low stock items', nf(low), `below ${PK.C.LOW_STOCK} qty`) + kpi('Warehouses', nf(new Set(items.map((i) => i.warehouse_id)).size));
        const rows = items.map((i) => ({ ...i, wh: whName(i.warehouse_id), cl: clientName(i.client_id), value: r2(num(i.stock) * num(i.rate)), _rowCls: num(i.stock) < PK.C.LOW_STOCK ? 'bg-red-50' : '' }));
        dataTable(body, {
          id: 'stock', rows, csvName: `warehouse-stock-${F.to}.csv`, empty: 'Is filter mein koi item nahi.',
          cols: [
            { key: 'wh', label: 'Warehouse' },
            ...(F.client === 'all' ? [{ key: 'cl', label: 'Client' }] : []),
            { key: 'name', label: 'Item' }, { key: 'unit', label: 'Unit' },
            money('rate', 'Rate'), { key: 'gst_percent', label: 'GST %', num: true, fmt: (v) => `${num(v)}%`, sortVal: (r) => num(r.gst_percent) },
            { key: 'stock', label: 'Stock', num: true, sortVal: (r) => num(r.stock), html: (r) => `<b class="${num(r.stock) < PK.C.LOW_STOCK ? 'text-red-700' : ''}">${nf(r.stock)}</b>` + (num(r.stock) < PK.C.LOW_STOCK ? ' ' + PK.badge('red', 'Low') : ''), csv: (r) => num(r.stock) },
            money('value', 'Value'),
          ],
          footer: (r) => ({ value: rs(r.reduce((s, x) => s + x.value, 0)) }),
        });
        return;
      }

      const bills = await fetchBills();
      const total = bills.reduce((s, b) => s + num(b.total_amount), 0);
      const gst = bills.reduce((s, b) => s + num(b.gst_amount), 0);
      const days = Math.max(1, Math.round((new Date(F.to) - new Date(F.from)) / 864e5) + 1);
      root.querySelector('#r-kpis').innerHTML = kpi('Kul Bikri / Total Sale', rs(total), `${PK.u.fmtDate(F.from)} – ${PK.u.fmtDate(F.to)}`) + kpi('GST collected', rs(gst)) + kpi('Bills', nf(bills.length), `${nf(new Set(bills.map((b) => b.party_name)).size)} parties`) + kpi('Avg per day', rs(total / days), `${days} days`);

      const common = [{ key: 'bills', label: 'Bills', num: true, sortVal: (r) => r.bills }, { key: 'parties', label: 'Parties', num: true, sortVal: (r) => r.parties }, money('taxable', 'Taxable'), money('gst', 'GST'), money('total', 'Total Sale')];
      const foot = sumFooter(['bills', 'taxable', 'gst', 'total']);

      if (F.tab === 'wh') {
        const rows = group(bills, (b) => b.warehouse_id, (b) => whName(b.warehouse_id)).map((g) => {
          const w = (allWarehouses || []).find((x) => String(x.id) === g.key) || {};
          return { ...g, location: w.location || '', cl: clientName(w.client_id) };
        });
        dataTable(body, {
          id: 'wh', rows, csvName: `warehouse-sales-${F.from}-to-${F.to}.csv`,
          cols: [{ key: 'label', label: 'Warehouse' }, { key: 'location', label: 'Location' }, ...(F.client === 'all' ? [{ key: 'cl', label: 'Client' }] : []), { key: 'qty', label: 'Qty', num: true, fmt: (v) => nf(v), sortVal: (r) => r.qty }, ...common],
          footer: foot,
        });
      } else if (F.tab === 'day') {
        const rows = group(bills, (b) => PK.u.dayKey(b.sale_date), (b) => PK.u.dayKey(b.sale_date));
        const max = Math.max(1, ...rows.map((r) => r.total));
        dataTable(body, {
          id: 'day', rows, csvName: `day-sales-${F.from}-to-${F.to}.csv`,
          cols: [
            { key: 'label', label: 'Date', html: (r) => `<span class="whitespace-nowrap">${esc(PK.u.fmtDate(r.label))}</span>`, text: (r) => r.label, csv: (r) => r.label },
            ...common,
            { key: 'bar', label: 'Trend', html: (r) => `<div class="h-3 rounded bg-wa/80" style="width:${Math.max(2, (r.total / max) * 100)}%;min-width:4px"></div>`, text: () => '', csv: () => '', sortVal: (r) => r.total, cls: 'w-[30%] min-w-[120px]' },
          ],
          footer: foot,
        });
      } else {
        const rows = group(bills, (b) => b.client_id, (b) => clientName(b.client_id));
        dataTable(body, {
          id: 'client', rows, csvName: `client-sales-${F.from}-to-${F.to}.csv`,
          cols: [{ key: 'label', label: 'Client' }, { key: 'qty', label: 'Qty', num: true, fmt: (v) => nf(v), sortVal: (r) => r.qty }, ...common],
          footer: foot,
        });
      }

      // detail list under every sales report
      const det = document.createElement('details');
      det.className = 'mt-6';
      det.innerHTML = `<summary class="cursor-pointer font-semibold text-wa-dark">Bill-wise detail (${nf(bills.length)})</summary><div class="mt-3"></div>`;
      body.appendChild(det);
      det.addEventListener('toggle', () => {
        if (!det.open || det._done) return; det._done = true;
        dataTable(det.querySelector('div'), {
          id: 'detail', rows: bills.map((b) => ({ ...b, wh: whName(b.warehouse_id), cl: clientName(b.client_id) })), csvName: `bills-${F.from}-to-${F.to}.csv`,
          cols: [
            { key: 'sale_date', label: 'Date', fmt: (v) => PK.u.fmtDate(v) }, ...(F.client === 'all' ? [{ key: 'cl', label: 'Client' }] : []),
            { key: 'wh', label: 'Warehouse' }, { key: 'party_name', label: 'Party' }, { key: 'item_name', label: 'Item' },
            { key: 'qty', label: 'Qty', num: true, fmt: (v) => nf(v), sortVal: (r) => num(r.qty) }, money('rate', 'Rate'), money('gst_amount', 'GST'), money('total_amount', 'Total'),
            { key: 'view', label: '', html: (r) => `<button data-v="${esc(r.id)}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">View</button>`, text: () => '', csv: () => '' },
          ],
        });
        det.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) PK.showBill(bills.find((x) => String(x.id) === b.dataset.v)); });
      });
    },
  });
  PK.on('client:changed', (c) => { F.client = c ? String(c.id) : 'all'; F.warehouse = 'all'; });
  PK.on('warehouses:changed', () => { allWarehouses = null; });

  /* ---------- Stock & Warehouses ---------- */
  const SW = { wh: 'all', q: '' };
  PK.register('stock', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">Pehle ek client select kariye.</div>`; return; }
      const S = PK.state;
      const byWh = (id) => S.items.filter((i) => String(i.warehouse_id) === String(id));
      root.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl font-extrabold leading-none">Stock & Warehouses</h1><p class="text-sm text-stone-500 mt-1">${esc(c.business_name)} · Godown aur maal</p></div>
            <div class="flex gap-2 flex-wrap">
              <button id="sw-addwh" class="${PK.cls.btn} bg-white border border-stone-300 hover:bg-stone-50">+ Add Warehouse</button>
              <button id="sw-additem" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" ${S.warehouses.length ? '' : 'disabled title="Pehle warehouse add kariye"'}>+ Add New Item</button>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            ${S.warehouses.map((w) => { const it = byWh(w.id); const low = it.filter((i) => num(i.stock) < PK.C.LOW_STOCK).length; return `
              <button data-wh="${esc(w.id)}" class="text-left ${PK.cls.card} p-4 hover:border-stone-400 ${SW.wh === String(w.id) ? 'ring-2 ring-wa' : ''}">
                <div class="font-head text-lg font-bold">${esc(w.name)}</div><div class="text-xs text-stone-500">${esc(w.location || '—')}</div>
                <div class="mt-2 text-sm">${nf(it.length)} items · <b>${rs(it.reduce((s, i) => s + num(i.stock) * num(i.rate), 0))}</b></div>
                ${low ? `<div class="mt-1">${PK.badge('red', low + ' low stock')}</div>` : ''}
              </button>`; }).join('') || `<div class="${PK.cls.card} p-4 text-stone-500 sm:col-span-2">Abhi koi warehouse nahi. "+ Add Warehouse" dabaiye.</div>`}
          </div>
          <section class="${PK.cls.card} p-3 sm:p-5">
            <div class="flex flex-wrap items-center gap-2 mb-3">
              <h2 class="font-head text-xl font-bold mr-auto">Items / Maal</h2>
              <select id="sw-filter" class="h-10 border border-stone-300 rounded-lg px-2 bg-white"><option value="all">All warehouses</option>${S.warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select>
            </div>
            <div id="sw-table"></div>
          </section>
        </div>`;
      const $ = (s) => root.querySelector(s);
      $('#sw-filter').value = SW.wh;
      $('#sw-filter').onchange = (e) => { SW.wh = e.target.value; PK.show('stock'); };
      root.querySelectorAll('[data-wh]').forEach((b) => (b.onclick = () => { SW.wh = SW.wh === b.dataset.wh ? 'all' : b.dataset.wh; PK.show('stock'); }));

      const rows = S.items.filter((i) => SW.wh === 'all' || String(i.warehouse_id) === SW.wh).map((i) => ({ ...i, wh: PK.whName(i.warehouse_id), value: r2(num(i.stock) * num(i.rate)), _rowCls: num(i.stock) < PK.C.LOW_STOCK ? 'bg-red-50' : '' }));
      dataTable($('#sw-table'), {
        id: 'sw', rows, csvName: `stock-${PK.u.today()}.csv`, empty: 'Koi item nahi. "+ Add New Item" dabaiye.',
        cols: [
          { key: 'name', label: 'Item' }, { key: 'wh', label: 'Warehouse' }, { key: 'unit', label: 'Unit' },
          money('rate', 'Rate'), { key: 'gst_percent', label: 'GST', num: true, fmt: (v) => `${num(v)}%`, sortVal: (r) => num(r.gst_percent) },
          { key: 'stock', label: 'Stock', num: true, sortVal: (r) => num(r.stock), html: (r) => `<b class="${num(r.stock) < PK.C.LOW_STOCK ? 'text-red-700' : ''}">${nf(r.stock)}</b>${num(r.stock) < PK.C.LOW_STOCK ? ' ' + PK.badge('red', 'Kam hai') : ''}`, csv: (r) => num(r.stock) },
          money('value', 'Value'),
          { key: 'act', label: '', text: () => '', csv: () => '', html: (r) => `<div class="flex justify-end gap-2"><button data-restock="${esc(r.id)}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">+ Maal aaya</button><button data-edit="${esc(r.id)}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Edit</button></div>` },
        ],
      });
      $('#sw-table').addEventListener('click', (e) => {
        const r = e.target.closest('[data-restock]'); if (r) return restock(S.items.find((i) => String(i.id) === r.dataset.restock));
        const ed = e.target.closest('[data-edit]'); if (ed) return itemForm(S.items.find((i) => String(i.id) === ed.dataset.edit));
      });
      $('#sw-addwh').onclick = warehouseForm;
      $('#sw-additem').onclick = () => itemForm(null);
    },
  });

  const refresh = async () => { await PK.loadClientData(); PK.show('stock'); };

  function warehouseForm() {
    const m = PK.modal({ title: 'Naya Warehouse / Godown', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Naam / Name</span><input name="name" required class="${PK.cls.input}" placeholder="e.g. Main Godown"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Location</span><input name="location" class="${PK.cls.input}" placeholder="e.g. Loni, Ghaziabad"></label>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save Warehouse</button>
      </form>` });
    const f = m.el.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const name = f.elements.name.value.trim(); if (!name) return;
      f.querySelector('button').disabled = true;
      try {
        await PK.db.run(PK.sb.from('warehouses').insert({ client_id: PK.state.clientId, name, location: f.elements.location.value.trim() || null }));
        PK.emit('warehouses:changed'); m.close(); PK.toast(`${name} add ho gaya`); refresh();
      } catch (err) { f.querySelector('button').disabled = false; }
    };
  }

  function itemForm(item) {
    const S = PK.state;
    const edit = !!item;
    const m = PK.modal({ title: edit ? `Edit – ${item.name}` : 'Naya Item / Add New Item', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Item ka naam / Name</span><input name="name" required class="${PK.cls.input}" value="${esc(item ? item.name : '')}" placeholder="e.g. Ultratech Cement"></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block col-span-2"><span class="block text-sm font-semibold text-stone-600 mb-1">Warehouse</span><select name="warehouse_id" class="${PK.cls.input}">${S.warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Unit</span><select name="unit" class="${PK.cls.input}">${[...new Set([...(item ? [item.unit] : []), ...PK.C.UNITS])].map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Rate (₹)</span><input name="rate" type="number" min="0" step="any" required class="${PK.cls.input}" value="${item ? esc(item.rate) : ''}"></label>
          <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">GST %</span><select name="gst_percent" class="${PK.cls.input}">${PK.C.GSTS.map((g) => `<option value="${g}">${g}%</option>`).join('')}</select></label>
          ${edit ? '' : `<label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Opening stock</span><input name="stock" type="number" min="0" step="any" required class="${PK.cls.input}"></label>`}
        </div>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Save Item'}</button>
      </form>` });
    const f = m.el.querySelector('form');
    if (item) { f.elements.warehouse_id.value = String(item.warehouse_id); f.elements.unit.value = item.unit; f.elements.gst_percent.value = String(num(item.gst_percent)); }
    else { f.elements.gst_percent.value = '18'; if (SW.wh !== 'all') f.elements.warehouse_id.value = SW.wh; }
    f.onsubmit = async (e) => {
      e.preventDefault();
      const row = { name: f.elements.name.value.trim(), warehouse_id: f.elements.warehouse_id.value, unit: f.elements.unit.value, rate: num(f.elements.rate.value), gst_percent: num(f.elements.gst_percent.value) };
      if (!row.name || row.rate <= 0) return PK.toast('Naam aur rate bharna zaroori hai', 'warn');
      f.querySelector('button').disabled = true;
      try {
        if (edit) await PK.db.run(PK.sb.from('items').update(row).eq('id', item.id).select('id'));
        else await PK.db.run(PK.sb.from('items').insert({ ...row, client_id: PK.state.clientId, stock: num(f.elements.stock.value) }));
        m.close(); PK.toast(edit ? 'Item update ho gaya' : `${row.name} add ho gaya`); refresh();
      } catch (err) { f.querySelector('button').disabled = false; }
    };
  }

  function restock(item) {
    const m = PK.modal({ title: `Maal aaya – ${item.name}`, body: `
      <form class="space-y-3">
        <p class="text-sm text-stone-600">Abhi stock: <b>${nf(item.stock)} ${esc(item.unit)}</b> · ${esc(PK.whName(item.warehouse_id))}</p>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Kitna aaya? (${esc(item.unit)})</span><input name="qty" type="number" min="0" step="any" required class="${PK.cls.input}"></label>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Stock badhaiye</button>
      </form>` });
    const f = m.el.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const q = num(f.elements.qty.value); if (q <= 0) return;
      f.querySelector('button').disabled = true;
      try { const n = await PK.db.adjust('items', item.id, 'stock', q); m.close(); PK.toast(`${item.name}: stock ab ${nf(n)}`); refresh(); }
      catch (err) { f.querySelector('button').disabled = false; }
    };
  }
})(window.PK);
