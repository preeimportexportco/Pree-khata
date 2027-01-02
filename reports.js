/* =====================================================================
   Pree Khata — reports.js
   1) Reports: Warehouse-wise Sales · Day-wise Sales · Client-wise Sales · Warehouse-wise Stock
      Global filters (Client, Warehouse, Date range, Party/Item search) + per-table search, sort, CSV.
   (Stock & Warehouses and Parties live in masters.js)
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;

  /* ---------- Reusable table: per-table search + sortable columns + CSV ---------- */
  function dataTable(el, { id, cols, rows, empty = 'Koi data nahi mila.', footer = null, csvName = 'report.csv', title = '', subtitle = '' }) {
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
        ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">${cols.map((c) => `<th class="${PK.cls.th} ${c.num ? 'text-right' : ''}"><button data-sort="${esc(c.key)}" class="hover:text-ink">${esc(c.label)}${st.sort === c.key ? (st.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead>
           <tbody>${r.map((row) => `<tr class="border-b border-slate-100 ${row._rowCls || ''}">${cols.map((c) => `<td class="${PK.cls.td} ${c.num ? 'text-right whitespace-nowrap' : ''} ${c.cls || ''}">${c.html ? c.html(row) : esc(c.fmt ? c.fmt(row[c.key], row) : row[c.key])}</td>`).join('')}</tr>`).join('')}</tbody>
           ${footer ? `<tfoot><tr class="border-t-2 border-slate-800 font-bold">${cols.map((c) => `<td class="${PK.cls.td} ${c.num ? 'text-right whitespace-nowrap' : ''}">${footer(r)[c.key] ?? ''}</td>`).join('')}</tr></tfoot>` : ''}</table>`
        : `<p class="text-slate-500 py-8 text-center">${esc(empty)}</p>`;
      el.querySelectorAll('[data-sort]').forEach((b) => (b.onclick = () => { st.dir = st.sort === b.dataset.sort ? -st.dir : -1; st.sort = b.dataset.sort; draw(); }));
      el._visible = r;
    }
    el.innerHTML = `<div class="flex flex-wrap gap-2 justify-between mb-3">
        <input data-tq class="${PK.cls.input} !h-10 max-w-xs" placeholder="Is table mein search…" value="${esc(st.q)}">
        <div class="flex flex-wrap gap-2">${PK.share ? PK.share.buttons(`dt-${id}`) : ''}<button data-csv class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Export CSV</button></div>
      </div><div data-tb class="overflow-x-auto"></div>`;
    el.querySelector('[data-tq]').oninput = PK.u.debounce((e) => { st.q = e.target.value; draw(); }, 150);
    el.querySelector('[data-csv]').onclick = () => PK.u.downloadCSV(csvName, cols.map((c) => ({ label: c.label, csv: (row) => (c.csv ? c.csv(row) : c.text ? c.text(row) : row[c.key]) })), el._visible || rows);
    /* v57: WhatsApp text + PDF of the rows on screen (after search / sort) */
    if (PK.share) {
      const shown = () => el._visible || rows;
      const vc = cols.filter((c) => c.label);
      const strip = (h) => String(h == null ? '' : h).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      const cell = (c, row) => { const v = c.fmt ? c.fmt(row[c.key], row) : c.text ? c.text(row) : c.csv ? c.csv(row) : row[c.key]; return strip(v); };
      const base = String(csvName).replace(/\.csv$/i, '');
      const name = title || base.replace(/-?\d{4}-\d{2}-\d{2}/g, '').replace(/[-_]+/g, ' ').trim().replace(/^./, (ch) => ch.toUpperCase()) || 'Report';
      const shop = (PK.client() || {}).business_name || '';
      PK.share.bind(el, `dt-${id}`, {
        text: () => {
          const r = shown(), max = 40;
          const lines = r.slice(0, max).map((row, i) => `${i + 1}. ${vc.map((c) => cell(c, row)).filter(Boolean).join(' · ')}`);
          const ft = footer && r.length ? vc.map((c) => strip(footer(r)[c.key])).filter(Boolean).join(' · ') : '';
          return [`*${name}*${shop ? ` — ${shop}` : ''}`, subtitle, '', ...lines, r.length > max ? `…aur ${nf(r.length - max)} (poori list PDF mein)` : '', ft ? `\n*Total:* ${ft}` : ''].filter((x) => x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
        },
        pdf: () => {
          const r = shown();
          return { title: name, subtitle: subtitle || `${nf(r.length)} rows · ${PK.u.today()}`, head: vc.map((c) => c.label), body: r.map((row) => vc.map((c) => cell(c, row))),
            foot: footer && r.length ? vc.map((c) => strip(footer(r)[c.key])) : null, right: vc.map((c, i) => (c.num ? i : -1)).filter((i) => i >= 0), wide: vc.length > 6, fileName: /\d{4}-\d{2}-\d{2}/.test(base) ? base : `${base}-${PK.u.today()}` };
        },
      });
    }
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
      let q = PK.sb.from('bills').select('id,client_id,warehouse_id,party_name,item_name,qty,rate,gst_amount,total_amount,sale_date,eway_bill_no,whatsapp_message,invoice_no,created_by_user_id,created_by_name').gte('sale_date', gte).lt('sale_date', lt);
      if (F.client !== 'all') q = q.eq('client_id', F.client);
      if (F.warehouse !== 'all') q = q.eq('warehouse_id', F.warehouse);
      return q.order('sale_date', { ascending: false });
    });
    const s = F.q.trim().toLowerCase();
    return s ? rows.filter((b) => `${b.party_name} ${b.item_name} ${b.created_by_name || ''}`.toLowerCase().includes(s)) : rows;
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
      const admin = PK.isAdmin();
      if (F.client === null) F.client = PK.state.clientId ? String(PK.state.clientId) : 'all';
      if (!admin) {
        // v77: the shop is not loaded yet (page opened straight on #reports) → wait for it instead of asking for client "null"
        if (PK.state.clientId === null || PK.state.clientId === undefined || PK.state.clientId === '') {
          root.innerHTML = '<div class="py-10 text-center text-slate-500">Shop load ho rahi hai…</div>';
          setTimeout(() => { if (/^#reports/.test(location.hash)) PK.show('reports'); }, 700);
          return;
        }
        F.client = String(PK.state.clientId); if (F.tab === 'client') F.tab = 'wh';
      }
      if (F.client === 'null' || F.client === 'undefined') F.client = 'all';
      if (!allWarehouses) allWarehouses = await PK.db.all(() => PK.sb.from('warehouses').select('id,client_id,name,location').order('name'));
      const whOpts = allWarehouses.filter((w) => F.client === 'all' || String(w.client_id) === F.client);
      if (F.warehouse !== 'all' && !whOpts.some((w) => String(w.id) === F.warehouse)) F.warehouse = 'all';

      const TABS = [['wh', 'Warehouse-wise Sales'], ['day', 'Day-wise Sales'], ['staff', 'Staff-wise (Generated by)'], ...(admin ? [['client', 'Client-wise Sales']] : []), ['stock', 'Warehouse-wise Stock']];
      root.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl font-extrabold leading-none">Reports</h1><p class="text-sm text-slate-500 mt-1">Bikri aur stock ki report — filter lagaiye, CSV nikaliye</p></div>
          </div>
          <form id="rf" class="${PK.cls.card} p-3 sm:p-4 grid gap-3 grid-cols-2 md:grid-cols-6 items-end">
            <label class="col-span-2 md:col-span-1 ${admin ? '' : 'hidden'}"><span class="block text-xs font-semibold text-slate-500 mb-1">Client</span>
              <select name="client" class="${PK.cls.input}">${admin ? '<option value="all">All clients</option>' : ''}${PK.state.clients.filter((c) => admin || String(c.id) === F.client).map((c) => `<option value="${esc(c.id)}">${esc(c.business_name)}</option>`).join('')}</select></label>
            <label class="col-span-2 md:col-span-1"><span class="block text-xs font-semibold text-slate-500 mb-1">Warehouse / Godown</span>
              <select name="warehouse" class="${PK.cls.input}"><option value="all">All warehouses</option>${whOpts.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}${F.client === 'all' ? ' · ' + esc(clientName(w.client_id)) : ''}</option>`).join('')}</select></label>
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">From</span><input type="date" name="from" class="${PK.cls.input}" value="${esc(F.from)}"></label>
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">To</span><input type="date" name="to" class="${PK.cls.input}" value="${esc(F.to)}"></label>
            <label class="col-span-2 md:col-span-1"><span class="block text-xs font-semibold text-slate-500 mb-1">Party / Item / Staff</span><input name="q" class="${PK.cls.input}" placeholder="e.g. Ramesh, cement, Ramu" value="${esc(F.q)}"></label>
            <div class="col-span-2 md:col-span-1 flex gap-2 flex-wrap">
              ${[['Aaj', 0], ['7d', 6], ['30d', 29], ['FY', 'fy']].map(([l, d]) => `<button type="button" data-range="${d}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">${l}</button>`).join('')}
            </div>
          </form>
          <div id="r-kpis" class="grid grid-cols-2 md:grid-cols-4 gap-3"></div>
          <section class="${PK.cls.card}">
            <div class="flex overflow-x-auto border-b border-slate-200" role="tablist">
              ${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${F.tab === k}" class="flex-none px-4 min-h-[50px] font-head font-bold border-b-4 whitespace-nowrap ${F.tab === k ? 'border-wa text-wa-dark' : 'border-transparent text-slate-500 hover:text-ink'}">${l}</button>`).join('')}
            </div>
            <div id="r-body" class="p-3 sm:p-5 text-slate-400">Loading…</div>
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
      body.classList.remove('text-slate-400');
      const kpi = (l, v, s = '') => `<div class="${PK.cls.card} p-4"><div class="text-xs font-semibold text-slate-500">${l}</div><div class="font-head font-extrabold text-2xl mt-1 whitespace-nowrap">${v}</div><div class="text-xs text-slate-500">${s}</div></div>`;

      if (F.tab === 'stock') {
        const items = await fetchItems();
        const value = items.reduce((s, i) => s + num(i.stock) * (num(i.purchase_rate) > 0 ? num(i.purchase_rate) : num(i.rate)), 0);
        const low = items.filter((i) => num(i.stock) < PK.C.LOW_STOCK).length;
        root.querySelector('#r-kpis').innerHTML = kpi('Items', nf(items.length)) + kpi('Stock value (kharid rate)', rs(value)) + kpi('Low stock items', nf(low), `below ${PK.C.LOW_STOCK} qty`) + kpi('Warehouses', nf(new Set(items.map((i) => i.warehouse_id)).size));
        const rows = items.map((i) => ({ ...i, wh: whName(i.warehouse_id), cl: clientName(i.client_id), value: r2(num(i.stock) * (num(i.purchase_rate) > 0 ? num(i.purchase_rate) : num(i.rate))), _rowCls: num(i.stock) < PK.C.LOW_STOCK ? 'bg-red-50' : '' }));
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
      } else if (F.tab === 'staff') {
        const rows = group(bills, (b) => `${b.client_id}|${b.created_by_user_id || b.created_by_name || '-'}`, (b) => b.created_by_name || 'Unknown (purane bill)').map((g) => {
          const one = bills.find((b) => `${b.client_id}|${b.created_by_user_id || b.created_by_name || '-'}` === g.key) || {};
          return { ...g, cl: clientName(one.client_id) };
        });
        dataTable(body, {
          id: 'staffr', rows, csvName: `staff-sales-${F.from}-to-${F.to}.csv`,
          cols: [{ key: 'label', label: 'Generated by' }, ...(F.client === 'all' ? [{ key: 'cl', label: 'Client' }] : []), ...common],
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
            { key: 'invoice_no', label: 'Invoice', fmt: (v) => v || '—' }, { key: 'wh', label: 'Warehouse' }, { key: 'party_name', label: 'Party' }, { key: 'item_name', label: 'Item' },
            { key: 'created_by_name', label: 'Generated by', fmt: (v) => v || '—' },
            { key: 'qty', label: 'Qty', num: true, fmt: (v) => nf(v), sortVal: (r) => num(r.qty) }, money('rate', 'Rate'), money('gst_amount', 'GST'), money('total_amount', 'Total'),
            { key: 'view', label: '', html: (r) => `<button data-v="${esc(r.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">View</button>`, text: () => '', csv: () => '' },
          ],
        });
        det.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) PK.showBill(bills.find((x) => String(x.id) === b.dataset.v)); });
      });
    },
  });
  PK.on('client:changed', (c) => { F.client = c ? String(c.id) : 'all'; F.warehouse = 'all'; });
  PK.on('warehouses:changed', () => { allWarehouses = null; });

})(window.PK);
