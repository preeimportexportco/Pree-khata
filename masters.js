/* =====================================================================
   Pree Khata — masters.js
   1) Stock & Warehouses: add warehouse, add/edit item (with HSN / UQC), "+ Maal aaya" restock
   2) Parties / Udhaar: add/edit party (GSTIN, address, pincode, state for E-Way), jama, WhatsApp reminder
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;
  const dataTable = PK.dataTable;
  const canDelete = () => PK.isOwner() || PK.isAdmin();   // staff can add/edit but never delete
  function confirmBox({ title, html, okLabel = 'Haan, delete kariye', danger = true, onOk }) {
    const m = PK.modal({ title, body: `<div class="space-y-3">${html}<p data-err class="text-sm text-red-700 hidden"></p>
      <div class="flex gap-2"><button data-ok class="${PK.cls.btn} flex-1 ${danger ? 'bg-red-600 hover:bg-red-700' : 'bg-wa hover:bg-wa-dark'} text-white">${okLabel}</button><button data-close class="${PK.cls.btn} bg-slate-100">Cancel</button></div></div>` });
    const ok = m.el.querySelector('[data-ok]');
    ok.onclick = async () => { ok.disabled = true; try { await onOk(m.el); m.close(); } catch (x) { const er = m.el.querySelector('[data-err]'); er.textContent = x.message || String(x); er.classList.remove('hidden'); ok.disabled = false; } };
    return m;
  }
  const money = (key, label) => ({ key, label, num: true, fmt: (v) => rs(v), sortVal: (r) => num(r[key]), csv: (r) => r2(r[key]) });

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
            <div><h1 class="font-head text-3xl font-extrabold leading-none">Stock & Warehouses</h1><p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · Godown aur maal</p></div>
            <div class="flex gap-2 flex-wrap">
              <button id="sw-addwh" class="${PK.cls.btn} bg-white border border-slate-300 hover:bg-slate-50">+ Add Warehouse</button>
              <button id="sw-additem" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" ${S.warehouses.length ? '' : 'disabled title="Pehle warehouse add kariye"'}>+ Add New Item</button>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            ${S.warehouses.map((w) => { const it = byWh(w.id); const low = it.filter((i) => num(i.stock) < PK.C.LOW_STOCK).length; return `
              <div class="${PK.cls.card} p-4 ${SW.wh === String(w.id) ? 'ring-2 ring-wa' : ''}">
                <button data-wh="${esc(w.id)}" class="text-left w-full">
                  <div class="font-head text-lg font-bold">${esc(w.name)}</div><div class="text-xs text-slate-500">${esc(w.location || '—')}</div>
                  <div class="mt-2 text-sm">${nf(it.length)} items · <b>${rs(it.reduce((s, i) => s + num(i.stock) * (num(i.purchase_rate) > 0 ? num(i.purchase_rate) : num(i.rate)), 0))}</b></div>
                  ${low ? `<div class="mt-1">${PK.badge('red', low + ' low stock')}</div>` : ''}
                </button>
                <div class="flex gap-2 mt-3 pt-3 border-t border-slate-100">
                  <button data-whedit="${esc(w.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>
                  ${canDelete() ? `<button data-whdel="${esc(w.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>` : ''}
                </div>
              </div>`; }).join('') || `<div class="${PK.cls.card} p-6 text-slate-500 sm:col-span-2 lg:col-span-4 text-center"><div class="font-semibold text-ink">Abhi koi warehouse nahi</div><div class="text-sm">"+ Add Warehouse" dabakar apna pehla godown / dukaan banaiye.</div></div>`}
          </div>
          <section class="${PK.cls.card} p-3 sm:p-5">
            <div class="flex flex-wrap items-center gap-2 mb-3">
              <h2 class="font-head text-xl font-bold mr-auto">Items / Maal</h2>
              <select id="sw-filter" class="h-10 border border-slate-300 rounded-lg px-2 bg-white"><option value="all">All warehouses</option>${S.warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select>
            </div>
            <div id="sw-table"></div>
          </section>
        </div>`;
      const $ = (s) => root.querySelector(s);
      $('#sw-filter').value = SW.wh;
      $('#sw-filter').onchange = (e) => { SW.wh = e.target.value; PK.show('stock'); };
      root.querySelectorAll('[data-wh]').forEach((b) => (b.onclick = () => { SW.wh = SW.wh === b.dataset.wh ? 'all' : b.dataset.wh; PK.show('stock'); }));
      const whById = (id) => S.warehouses.find((w) => String(w.id) === String(id));
      root.querySelectorAll('[data-whedit]').forEach((b) => (b.onclick = () => warehouseForm(whById(b.dataset.whedit))));
      root.querySelectorAll('[data-whdel]').forEach((b) => (b.onclick = () => deleteWarehouse(whById(b.dataset.whdel))));

      // v59: kharid (purchase bills) + bikri (sale bills) per item · v60: slow network → the table shows first, history fills in after
      const histP = moveHistory().catch(() => ({ buy: new Map(), sell: new Map() }));
      let late = false;
      const hist = await Promise.race([histP, new Promise((ok) => setTimeout(() => { late = true; ok({ buy: new Map(), sell: new Map(), late: true }); }, 5000))]);
      if (late) histP.then(() => { if (PK.state.view === 'stock' && document.body.contains(root)) PK.show('stock'); }).catch(() => {});
      const rows = S.items.filter((i) => SW.wh === 'all' || String(i.warehouse_id) === SW.wh).map((i) => {
        const h = hist.buy.get(String(i.id)) || [], sl = hist.sell.get(String(i.id)) || [];
        const cost = num(i.purchase_rate) > 0 ? num(i.purchase_rate) : num(i.rate);   // v59: stock value at kharid rate (sale rate if none)
        return { ...i, wh: PK.whName(i.warehouse_id), value: r2(num(i.stock) * cost), _rowCls: num(i.stock) < PK.C.LOW_STOCK ? 'bg-red-50' : '', _h: h, _s: sl, sup: h[0] ? h[0].who : '',
          inQ: r2(h.reduce((t, x) => t + x.qty, 0)), outQ: r2(sl.reduce((t, x) => t + x.qty, 0)) };
      });
      dataTable($('#sw-table'), {
        id: 'sw', rows, csvName: `stock-${PK.u.today()}.csv`, empty: 'Koi item nahi. "+ Add New Item" dabaiye.',
        cols: [
          { key: 'name', label: 'Item' }, { key: 'wh', label: 'Warehouse' }, { key: 'unit', label: 'Unit' },
          { key: 'hsn_code', label: 'HSN', html: (r) => (r.hsn_code ? esc(r.hsn_code) : '<span class="text-amber-700 text-xs font-semibold">HSN daaliye</span>'), text: (r) => r.hsn_code || '' },
          money('rate', 'Rate'), { key: 'gst_percent', label: 'GST', num: true, fmt: (v) => `${num(v)}%`, sortVal: (r) => num(r.gst_percent) },
          { key: 'stock', label: 'Stock', num: true, sortVal: (r) => num(r.stock), html: (r) => `<b class="${num(r.stock) < PK.C.LOW_STOCK ? 'text-red-700' : ''}">${nf(r.stock)}</b>${num(r.stock) < PK.C.LOW_STOCK ? ' ' + PK.badge('red', 'Kam hai') : ''}`, csv: (r) => num(r.stock) },
          money('value', 'Value'),
          { key: 'sup', label: 'Kharid (aaya) / Bikri (gaya)', text: (r) => `${r.sup} ${r._s[0] ? r._s[0].who : ''}`, sortVal: (r) => r.inQ,
            csv: (r) => `Kharid ${r.inQ}${r._h[0] ? ` (last ${r._h[0].who} @ ${r._h[0].rate})` : ''} · Bikri ${r.outQ}${r._s[0] ? ` (last ${r._s[0].who} @ ${r._s[0].rate})` : ''}`,
            html: (r) => `<button data-hist="${esc(r.id)}" class="text-left text-xs leading-snug space-y-0.5 hover:underline">
              <div class="whitespace-nowrap"><span class="inline-block rounded px-1 bg-emerald-100 text-emerald-800 font-bold text-[10px]">KHARID</span> ${r._h.length ? `<b>${nf(r.inQ)}</b> · ${esc(r._h[0].who)} <span class="text-slate-500">${rs(r._h[0].rate)}</span>` : num(r.purchase_rate) > 0 ? `<span class="text-slate-500">rate ${rs(r.purchase_rate)}</span>` : '<span class="text-slate-400">—</span>'}</div>
              <div class="whitespace-nowrap"><span class="inline-block rounded px-1 bg-blue-100 text-blue-800 font-bold text-[10px]">BIKRI</span> ${r._s.length ? `<b>${nf(r.outQ)}</b> · ${esc(r._s[0].who)} <span class="text-slate-500">${rs(r._s[0].rate)}</span>` : '<span class="text-slate-400">—</span>'}</div></button>` },
          { key: 'act', label: '', text: () => '', csv: () => '', html: (r) => `<div class="flex justify-end gap-2"><button data-sell="${esc(r.id)}" class="${PK.cls.btnSm} bg-blue-50 text-blue-800 hover:bg-blue-100 whitespace-nowrap" title="Is item ka sale bill banaiye">🧾 Becho</button><button data-restock="${esc(r.id)}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">+ Maal aaya</button><button data-edit="${esc(r.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>${canDelete() ? `<button data-del="${esc(r.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>` : ''}</div>` },
        ],
      });
      $('#sw-table').addEventListener('click', (e) => {
        const dl = e.target.closest('[data-del]'); if (dl) return deleteItem(S.items.find((i) => String(i.id) === dl.dataset.del));
        const sl = e.target.closest('[data-sell]'); if (sl) { const it = S.items.find((i) => String(i.id) === sl.dataset.sell); if (it && PK.manual && PK.manual.addItem) PK.manual.addItem(it); return; }   // v64
        const r = e.target.closest('[data-restock]'); if (r) return restock(S.items.find((i) => String(i.id) === r.dataset.restock));
        const ed = e.target.closest('[data-edit]'); if (ed) return itemForm(S.items.find((i) => String(i.id) === ed.dataset.edit));
        const hs = e.target.closest('[data-hist]'); if (hs) { const it = S.items.find((i) => String(i.id) === hs.dataset.hist); return it && histModal(it, hist.buy.get(String(it.id)) || [], hist.sell.get(String(it.id)) || []); }
      });
      $('#sw-addwh').onclick = () => warehouseForm(null);
      $('#sw-additem').onclick = () => itemForm(null);
    },
  });

  const refresh = async () => { await PK.loadClientData(); PK.show('stock'); };

  /* v59: item movement — KHARID from purchase bills (supplier, rate, date) and BIKRI from sale bills (party, bill no., rate) */
  let HC = { key: '', at: 0, v: { buy: new Map(), sell: new Map() } };
  async function moveHistory() {
    const id = PK.state.clientId; if (!id) return { buy: new Map(), sell: new Map() };
    if (HC.key === String(id) && Date.now() - HC.at < 30000) return HC.v;
    const byName = new Map((PK.state.items || []).map((i) => [String(i.name).trim().toLowerCase(), String(i.id)]));
    const keyOf = (ref, name) => (ref && (PK.state.items || []).some((i) => String(i.id) === String(ref)) ? String(ref) : byName.get(String(name || '').trim().toLowerCase()) || (ref ? String(ref) : ''));
    const [pq0, sales] = await Promise.all([
      PK.sb.from('purchase_lines').select('item_ref,item_name,qty,rate,unit,purchase_id,purchases(id,ref_no,supplier_name,purchase_date,currency,fx_rate)').eq('client_id', id).order('id', { ascending: false }).limit(5000),
      PK.db.all(() => PK.sb.from('bills').select('id,invoice_no,sale_date,party_name,item_ref,item_name,qty,rate,total_amount,currency').eq('client_id', id).order('sale_date', { ascending: false }), 20000).catch(() => []),
    ]);
    const pq = pq0 || { data: [] };
    const buy = new Map(), sell = new Map(), add = (m, k, v) => { if (!k) return; if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    if (!pq.error) for (const l of pq.data || []) {
      const p = l.purchases || {};
      add(buy, keyOf(l.item_ref, l.item_name), { who: p.supplier_name || '—', date: p.purchase_date || '', ref: p.ref_no || '', pid: p.id || l.purchase_id, qty: num(l.qty), unit: l.unit || '', rate: r2(num(l.rate) * (p.currency === 'CNY' ? num(p.fx_rate) || 1 : 1)) });
    }
    for (const b of sales || []) add(sell, keyOf(b.item_ref, b.item_name), { who: b.party_name || '—', date: String(b.sale_date || ''), ref: b.invoice_no || '', qty: num(b.qty), rate: num(b.rate), total: num(b.total_amount), billId: b.id });
    for (const v of buy.values()) v.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    for (const v of sell.values()) v.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    HC = { key: String(id), at: Date.now(), v: { buy, sell } };
    return HC.v;
  }
  PK.on('purchase:saved', () => { HC.at = 0; });
  PK.on('bill:saved', () => { HC.at = 0; });
  const dOnly = (v) => { const s = String(v || ''); return PK.u.fmtDate(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s).split(',')[0]; };
  function histModal(it, h, sl) {
    const inQ = r2(h.reduce((t, x) => t + x.qty, 0)), outQ = r2(sl.reduce((t, x) => t + x.qty, 0));
    const th = (l, r) => `<th class="${PK.cls.th} ${r ? 'text-right' : ''}">${l}</th>`;
    const m = PK.modal({ title: `${it.name} — kharid aur bikri`, wide: true, body: `
      <div class="grid grid-cols-3 gap-2 mb-4">
        <div class="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><div class="text-xs text-emerald-800 font-semibold">KHARID (aaya)</div><div class="font-head text-xl font-extrabold">${nf(inQ)} <span class="text-sm font-semibold">${esc(it.unit || '')}</span></div><div class="text-[11px] text-slate-500">${nf(h.length)} purchase bill</div></div>
        <div class="rounded-xl border border-blue-200 bg-blue-50 p-3"><div class="text-xs text-blue-800 font-semibold">BIKRI (gaya)</div><div class="font-head text-xl font-extrabold">${nf(outQ)} <span class="text-sm font-semibold">${esc(it.unit || '')}</span></div><div class="text-[11px] text-slate-500">${nf(new Set(sl.map((x) => x.ref)).size)} sale bill</div></div>
        <div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-600 font-semibold">STOCK (abhi)</div><div class="font-head text-xl font-extrabold">${nf(it.stock)} <span class="text-sm font-semibold">${esc(it.unit || '')}</span></div><div class="text-[11px] text-slate-500">${esc(PK.whName(it.warehouse_id))}</div></div>
      </div>
      <p class="text-xs text-slate-500 mb-2">Kisi bill par tap kariye — poora bill khulega.</p>
      <h4 class="font-head font-bold text-emerald-800 mb-1">🟢 Kharid — kisse liya</h4>
      ${h.length ? `<div class="overflow-x-auto mb-4"><table class="w-full text-sm"><thead><tr class="border-b border-slate-200">${th('Date')}${th('Supplier')}${th('Purchase bill')}${th('Qty', 1)}${th('Rate', 1)}</tr></thead>
        <tbody>${h.map((x) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} whitespace-nowrap">${esc(dOnly(x.date))}</td><td class="${PK.cls.td} font-semibold">${esc(x.who)}</td><td class="${PK.cls.td}">${x.pid ? `<button type="button" data-hpur="${esc(x.pid)}" class="font-mono text-xs font-semibold text-wa-dark underline">${esc(x.ref)}</button>` : esc(x.ref)}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${nf(x.qty)} ${esc(x.unit)}</td><td class="${PK.cls.td} text-right">${rs(x.rate)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="text-sm text-slate-500 mb-4">Abhi koi purchase bill nahi (opening stock / “Maal aaya” se stock aaya hoga).</p>'}
      <h4 class="font-head font-bold text-blue-800 mb-1">🔵 Bikri — kisko becha</h4>
      ${sl.length ? `<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b border-slate-200">${th('Date')}${th('Party')}${th('Sale bill')}${th('Qty', 1)}${th('Rate', 1)}${th('Amount', 1)}</tr></thead>
        <tbody>${sl.slice(0, 300).map((x) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} whitespace-nowrap">${esc(dOnly(x.date))}</td><td class="${PK.cls.td} font-semibold">${esc(x.who)}</td><td class="${PK.cls.td}">${x.ref ? `<button type="button" data-hsale="${esc(x.ref)}" class="font-mono text-xs font-semibold text-wa-dark underline">${esc(x.ref)}</button>` : '—'}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${nf(x.qty)} ${esc(it.unit || '')}</td><td class="${PK.cls.td} text-right">${rs(x.rate)}</td><td class="${PK.cls.td} text-right">${rs(x.total)}</td></tr>`).join('')}</tbody></table>${sl.length > 300 ? `<p class="text-xs text-slate-500 mt-1">Pehle 300 dikhaye — poori list Reports mein.</p>` : ''}</div>`
        : '<p class="text-sm text-slate-500">Abhi tak nahi bika.</p>'}` });
    m.el.addEventListener('click', (e) => {
      const pb = e.target.closest('[data-hpur]'); if (pb && PK.purchase) return (PK.purchase.view || PK.purchase.print)(pb.dataset.hpur);
      const sb = e.target.closest('[data-hsale]'); if (sb && PK.showBill) return PK.showBill({ client_id: PK.state.clientId, invoice_no: sb.dataset.hsale });
    });
  }

  function warehouseForm(w = null) {
    const edit = !!w;
    const m = PK.modal({ title: edit ? `Edit – ${w.name}` : 'Naya Warehouse / Godown', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Naam / Name</span><input name="name" required maxlength="60" class="${PK.cls.input}" value="${esc(w ? w.name : '')}" placeholder="e.g. Main Godown"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Location</span><input name="location" maxlength="120" class="${PK.cls.input}" value="${esc(w ? w.location || '' : '')}" placeholder="e.g. Loni, Ghaziabad"></label>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Save Warehouse'}</button>
      </form>` });
    const f = m.el.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const name = f.elements.name.value.trim(); if (!name) return;
      const dup = PK.state.warehouses.find((x) => x.name.trim().toLowerCase() === name.toLowerCase() && (!w || String(x.id) !== String(w.id)));
      if (dup) return PK.toast('Is naam ka warehouse pehle se hai', 'warn');
      f.querySelector('button').disabled = true;
      try {
        const row = { name, location: f.elements.location.value.trim() || null };
        if (edit) await PK.db.run(PK.sb.from('warehouses').update(row).eq('id', w.id).select('id'));
        else await PK.db.run(PK.sb.from('warehouses').insert({ ...row, client_id: PK.state.clientId }));
        PK.emit('warehouses:changed'); m.close(); PK.toast(edit ? 'Warehouse update ho gaya' : `${name} add ho gaya`); refresh();
      } catch (err) { f.querySelector('button').disabled = false; }
    };
  }

  function deleteWarehouse(w) {
    if (!w || !canDelete()) return;
    const S = PK.state;
    const items = S.items.filter((i) => String(i.warehouse_id) === String(w.id));
    const others = S.warehouses.filter((x) => String(x.id) !== String(w.id));
    const html = items.length
      ? `<p class="text-sm">Is warehouse mein <b>${nf(items.length)} items</b> hain. Unhe kahan shift karein?</p>
         ${others.length ? `<select data-move class="${PK.cls.input}">${others.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} mein shift karo</option>`).join('')}<option value="__delete">Items bhi delete karo</option></select>` : `<p class="text-sm text-amber-700">Koi doosra warehouse nahi hai — items bhi delete ho jayenge.</p>`}
         <p class="text-xs text-slate-500">Purane bills par warehouse ka naam bana rahega.</p>`
      : '<p class="text-sm">Yeh warehouse khaali hai. Purane bills par iska naam bana rahega.</p>';
    confirmBox({
      title: `Delete warehouse – ${w.name}`, html,
      onOk: async (el) => {
        if (items.length) {
          const sel = el.querySelector('[data-move]');
          const target = sel ? sel.value : '__delete';
          if (target === '__delete') await PK.db.run(PK.sb.from('items').delete().eq('warehouse_id', w.id).eq('client_id', PK.state.clientId).select('id'));
          else await PK.db.run(PK.sb.from('items').update({ warehouse_id: target }).eq('warehouse_id', w.id).eq('client_id', PK.state.clientId).select('id'));
        }
        const del = await PK.db.run(PK.sb.from('warehouses').delete().eq('id', w.id).select('id'));
        if (!del.length) throw new Error('Delete blocked — sirf shop owner ya admin delete kar sakta hai');
        if (SW.wh === String(w.id)) SW.wh = 'all';
        PK.emit('warehouses:changed'); PK.toast(`${w.name} delete ho gaya`); refresh();
      },
    });
  }

  function deleteItem(it, after) {
    if (!it || !canDelete()) return;
    confirmBox({
      title: `Delete item – ${it.name}`,
      html: `<p class="text-sm">Stock: <b>${nf(it.stock)} ${esc(it.unit || '')}</b> · ${esc(PK.whName(it.warehouse_id))}</p><p class="text-xs text-slate-500">Purane bills par item ka naam bana rahega.</p>`,
      onOk: async () => {
        const del = await PK.db.run(PK.sb.from('items').delete().eq('id', it.id).select('id'));
        if (!del.length) throw new Error('Delete blocked — sirf shop owner ya admin delete kar sakta hai');
        PK.toast(`${it.name} delete ho gaya`); if (after) { await PK.loadClientData(); after(); } else refresh();
      },
    });
  }

  function itemForm(item, after, preset = {}) {   // v57: preset = { name, stock, rate } when opened from a bill row
    const S = PK.state;
    const edit = !!item;
    const m = PK.modal({ title: edit ? `Edit – ${item.name}` : 'Naya Item / Add New Item', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Item ka naam / Name</span><input name="name" required class="${PK.cls.input}" value="${esc(item ? item.name : preset.name || '')}" placeholder="e.g. Ultratech Cement"></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block col-span-2"><span class="block text-sm font-semibold text-slate-600 mb-1">Warehouse</span><select name="warehouse_id" class="${PK.cls.input}">${S.warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Unit</span><select name="unit" class="${PK.cls.input}">${[...new Set([...(item ? [item.unit] : []), ...PK.C.UNITS])].map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Bechne ka rate (₹) <span class="font-normal text-slate-400">(optional)</span></span><input name="rate" type="number" min="0" step="any" class="${PK.cls.input}" placeholder="Bill par bolkar bhi" value="${item && num(item.rate) > 0 ? esc(item.rate) : !item && num(preset.rate) > 0 ? esc(preset.rate) : ''}"></label>
          <label class="block ${(PK.client() || {}).gst_enabled ? '' : 'hidden'}"><span class="block text-sm font-semibold text-slate-600 mb-1">GST %</span><select name="gst_percent" class="${PK.cls.input}">${PK.C.GSTS.map((g) => `<option value="${g}">${g}%</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">HSN code <span class="font-normal text-slate-400">(E-Way ke liye)</span></span><input name="hsn_code" inputmode="numeric" pattern="\\d{4,8}" class="${PK.cls.input}" value="${esc(item ? item.hsn_code || '' : '')}" placeholder="e.g. 2523"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GST unit (UQC)</span><select name="uqc" class="${PK.cls.input}"><option value="">Auto from unit</option>${PK.C.UQCS.map((x) => `<option>${x}</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">${edit ? 'Stock qty (abhi)' : 'Opening stock'}</span><input name="stock" type="number" min="0" step="any" required class="${PK.cls.input}" value="${edit ? esc(item.stock) : preset.stock !== undefined ? esc(preset.stock) : ''}"></label>${!edit && preset.hint ? `<p class="col-span-2 text-xs text-slate-500">${esc(preset.hint)}</p>` : ''}
        </div>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Save Item'}</button>
      </form>` });
    const f = m.el.querySelector('form');
    if (item) { f.elements.warehouse_id.value = String(item.warehouse_id); f.elements.unit.value = item.unit; f.elements.gst_percent.value = String(num(item.gst_percent)); f.elements.uqc.value = item.uqc || ''; }
    else { f.elements.gst_percent.value = '18'; if (SW.wh !== 'all') f.elements.warehouse_id.value = SW.wh; }
    f.onsubmit = async (e) => {
      e.preventDefault();
      const row = { name: f.elements.name.value.trim(), warehouse_id: f.elements.warehouse_id.value, unit: f.elements.unit.value, rate: num(f.elements.rate.value), gst_percent: num(f.elements.gst_percent.value),
        hsn_code: f.elements.hsn_code.value.replace(/\D/g, '') || null, uqc: f.elements.uqc.value || null };
      if (!row.name || row.rate < 0) return PK.toast('Item ka naam zaroori hai', 'warn');   // v40: rate optional
      if (row.hsn_code && !/^\d{4,8}$/.test(row.hsn_code)) return PK.toast('HSN 4 se 8 digit ka hota hai', 'warn');
      f.querySelector('button').disabled = true;
      try {
        if (edit) {
          const newStock = num(f.elements.stock.value);
          if (newStock < 0) { f.querySelector('button').disabled = false; return PK.toast('Stock minus nahi ho sakta', 'warn'); }
          await PK.db.run(PK.sb.from('items').update({ ...row, stock: newStock }).eq('id', item.id).select('id'));
        }
        let made = null;
        if (!edit) { const ins = await PK.db.run(PK.sb.from('items').insert({ ...row, client_id: PK.state.clientId, stock: num(f.elements.stock.value) }).select('id')); made = ins && ins[0]; }
        m.close(); PK.toast(edit ? 'Item update ho gaya' : `${row.name} add ho gaya`);
        if (after) { await PK.loadClientData(); after(made ? (PK.state.items || []).find((x) => String(x.id) === String(made.id)) || null : null); } else refresh();
      } catch (err) { f.querySelector('button').disabled = false; }
    };
  }

  /* v58: a name typed on a bill is not in the list → "Naya item?" — similar items first (pick or edit one),
     then a toggle to add it: name, unit, opening stock (optional), purchase / sale rate (optional).
     o = { ctx: 'purchase' | 'sale', rate, unit, after(item) } */
  function askNewItem(typed, o = {}) {
    const S = PK.state, pur = o.ctx !== 'sale', name0 = String(typed || '').trim();
    const sims = ((PK.typeaheadRank && name0 ? PK.typeaheadRank('item', name0) : []) || []).map((x) => (S.items || []).find((i) => String(i.id) === String(x.id))).filter(Boolean).slice(0, 6);
    const units = [...new Set([...(o.unit ? [o.unit] : []), ...PK.C.UNITS, ...(S.items || []).map((i) => i.unit).filter(Boolean)])];
    const many = (S.warehouses || []).length > 1, G = !!(PK.client() || {}).gst_enabled;
    const simRow = (it) => `<div class="flex flex-wrap items-center gap-2 p-2.5">
        <div class="flex-1 min-w-[150px]"><div class="font-semibold leading-tight">${esc(it.name)}</div>
          <div class="text-xs text-slate-500">${nf(it.stock)} ${esc(it.unit || '')} stock${num(it.purchase_rate) > 0 ? ` · kharid ${rs(it.purchase_rate)}` : ''}${num(it.rate) > 0 ? ` · bikri ${rs(it.rate)}` : ''}${many ? ` · ${esc(PK.whName(it.warehouse_id))}` : ''}</div></div>
        <button type="button" data-use="${esc(it.id)}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100">Yahi hai</button>
        <button type="button" data-editit="${esc(it.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">✏️ Edit</button></div>`;
    const m = PK.modal({ title: 'Naya item?', body: `
      <div class="space-y-4">
        <p class="text-sm text-slate-600"><b class="text-ink">“${esc(name0)}”</b> aapki item list mein nahi mila.</p>
        ${sims.length ? `<div><div class="text-sm font-semibold mb-1.5">Milte-julte items — inmein se koi hai?</div>
          <div class="border border-slate-200 rounded-xl divide-y divide-slate-100">${sims.map(simRow).join('')}</div></div>` : ''}
        <button type="button" role="switch" aria-checked="false" data-newt class="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-300 p-3 text-left hover:bg-slate-50">
          <span><span class="block font-semibold">Haan, yeh naya item hai</span><span class="block text-xs text-slate-500">On kariye — naam, unit daal kar list mein add karo</span></span>
          <span data-track class="relative flex-none w-12 h-7 rounded-full bg-slate-300 transition-colors"><span data-knob class="absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform"></span></span>
        </button>
        <form data-nf class="space-y-3 hidden" autocomplete="off">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Item ka naam</span><input name="name" required maxlength="120" class="${PK.cls.input}" value="${esc(name0)}"></label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Unit</span><select name="unit" class="${PK.cls.input}">${units.map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
            <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Opening stock <span class="font-normal text-slate-400">(optional)</span></span><input name="stock" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}" placeholder="0"></label>
            <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Kharid rate ₹ <span class="font-normal text-slate-400">(optional)</span></span><input name="prate" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}" value="${pur && num(o.rate) > 0 ? esc(o.rate) : ''}"></label>
            <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Bechne ka rate ₹ <span class="font-normal text-slate-400">(optional)</span></span><input name="rate" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}" value="${!pur && num(o.rate) > 0 ? esc(o.rate) : ''}"></label>
            ${many ? `<label class="block col-span-2"><span class="block text-sm font-semibold text-slate-600 mb-1">Warehouse</span><select name="warehouse_id" class="${PK.cls.input}">${S.warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></label>` : ''}
            ${G ? `<label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GST %</span><select name="gst_percent" class="${PK.cls.input}">${PK.C.GSTS.map((g) => `<option value="${g}">${g}%</option>`).join('')}</select></label>` : ''}
          </div>
          <p class="text-xs text-slate-500">${pur ? 'Purchase save hone par is bill ki qty stock mein apne aap jud jayegi.' : 'Bill save hone par stock apne aap kam hoga.'} HSN baad mein Stock page se daal sakte hain.</p>
          <p data-nerr class="text-sm text-red-700 hidden" role="alert"></p>
          <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Item add karo</button>
        </form>
      </div>` });
    const el = m.el, f = el.querySelector('[data-nf]'), sw = el.querySelector('[data-newt]');
    if (o.unit && f.elements.unit) f.elements.unit.value = o.unit;
    if (G && f.elements.gst_percent) f.elements.gst_percent.value = '18';
    if (many && f.elements.warehouse_id) { const w = (o.warehouseId && String(o.warehouseId)) || (SW.wh !== 'all' ? SW.wh : ''); if (w) f.elements.warehouse_id.value = w; }
    const setOn = (on) => {
      sw.setAttribute('aria-checked', String(on));
      sw.classList.toggle('border-wa', on); sw.classList.toggle('bg-wa-light', on);
      el.querySelector('[data-track]').classList.toggle('bg-wa', on); el.querySelector('[data-track]').classList.toggle('bg-slate-300', !on);
      el.querySelector('[data-knob]').classList.toggle('translate-x-5', on);
      f.classList.toggle('hidden', !on);
      if (on) setTimeout(() => { const x = f.elements.unit; if (x) x.focus(); }, 30);
    };
    setOn(!sims.length);   // nothing similar → the add form is open straight away
    sw.onclick = () => setOn(sw.getAttribute('aria-checked') !== 'true');
    const done = (it) => { if (o.after) o.after(it || null); };
    el.addEventListener('click', (e) => {
      const u = e.target.closest('[data-use]');
      if (u) { const it = (S.items || []).find((x) => String(x.id) === u.dataset.use); m.close(); return done(it); }
      const ed = e.target.closest('[data-editit]');
      if (ed) {
        const it = (S.items || []).find((x) => String(x.id) === ed.dataset.editit); if (!it) return;
        m.close();
        itemForm(it, () => done((PK.state.items || []).find((x) => String(x.id) === String(it.id)) || it));
      }
    });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = el.querySelector('[data-nerr]'), bad = (t) => { err.textContent = t; err.classList.remove('hidden'); };
      const nm = f.elements.name.value.replace(/\s+/g, ' ').trim();
      if (!nm) return bad('Item ka naam likhiye');
      const dup = (S.items || []).find((x) => x.name.trim().toLowerCase() === nm.toLowerCase());
      if (dup) { m.close(); PK.toast(`${dup.name} pehle se list mein hai — wahi laga diya`); return done(dup); }
      const stock = num(f.elements.stock.value), prate = num(f.elements.prate.value), rate = num(f.elements.rate.value);
      if (stock < 0 || prate < 0 || rate < 0) return bad('Minus number nahi chalega');
      const wh = many && f.elements.warehouse_id ? f.elements.warehouse_id.value : (S.warehouses[0] && S.warehouses[0].id);
      if (!wh) return bad('Pehle Stock page par ek warehouse banaiye');
      const row = { client_id: PK.state.clientId, name: nm, warehouse_id: wh, unit: f.elements.unit.value, rate, gst_percent: G && f.elements.gst_percent ? num(f.elements.gst_percent.value) : 0, stock };
      if (prate > 0) row.purchase_rate = prate;
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true; btn.textContent = 'Add ho raha hai…';
      try {
        const ins = await PK.db.run(PK.sb.from('items').insert(row).select('id'));
        const id = ins && ins[0] && ins[0].id;
        await PK.loadClientData();
        m.close(); PK.toast(`✅ ${nm} item list mein add ho gaya`);
        done((PK.state.items || []).find((x) => String(x.id) === String(id)) || (PK.state.items || []).find((x) => x.name.trim().toLowerCase() === nm.toLowerCase()));
      } catch (x) { btn.disabled = false; btn.textContent = 'Item add karo'; bad((x && x.message) || 'Item add nahi hua'); }
    };
  }

  /* v13: the History page edits / deletes items with the same forms */
  PK.partyTools = { add: (name, after) => partyForm(null, after, { name: String(name || '').trim() }), edit: (p, after) => partyForm(p, after) };   // v67: from the bill's party list
  PK.itemTools = { edit: (it, after, preset) => itemForm(it, after, preset), remove: (it, after) => deleteItem(it, after), canDelete, ask: (name, o) => askNewItem(name, o) };

  function restock(item) {
    const m = PK.modal({ title: `Maal aaya – ${item.name}`, body: `
      <form class="space-y-3">
        <p class="text-sm text-slate-600">Abhi stock: <b>${nf(item.stock)} ${esc(item.unit)}</b> · ${esc(PK.whName(item.warehouse_id))}</p>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Kitna aaya? (${esc(item.unit)})</span><input name="qty" type="number" min="0" step="any" required class="${PK.cls.input}"></label>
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

  /* ---------- Parties / Udhaar ---------- */
  PK.register('parties', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">Pehle ek client select kariye.</div>`; return; }
      const S = PK.state;
      const total = S.parties.reduce((s, p) => s + num(p.udhaar_balance), 0);
      root.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl font-extrabold leading-none">Parties / Udhaar</h1>
              <p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · Kul udhaar <b class="text-red-700">${rs(total)}</b> · ${nf(S.parties.length)} parties</p></div>
            <button id="pt-add" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">+ Add Party</button>
          </div>
          <section class="${PK.cls.card} p-3 sm:p-5"><div id="pt-table"></div></section>
        </div>`;
      const rows = S.parties.map((p) => ({ ...p, ready: !!(p.address && p.place && /^\d{6}$/.test(String(p.pincode || '')) && (p.state_code || p.gstin)) }));
      dataTable(root.querySelector('#pt-table'), {
        id: 'parties', rows, csvName: `parties-${PK.u.today()}.csv`, empty: 'Koi party nahi. "+ Add Party" dabaiye.',
        cols: [
          { key: 'name', label: 'Party / Grahak', html: (r) => `<b>${esc(r.name)}</b>${r.gstin ? `<div class="text-xs text-slate-500 font-mono">${esc(r.gstin)}</div>` : ''}`, text: (r) => r.name },
          { key: 'phone', label: 'Phone', fmt: (v) => v || '—' },
          { key: 'place', label: 'City', fmt: (v, r) => [r.place, r.pincode].filter(Boolean).join(' · ') || '—', text: (r) => `${r.place || ''} ${r.pincode || ''}` },
          { key: 'ready', label: 'E-Way details', html: (r) => (r.ready ? PK.badge('green', 'Ready') : PK.badge('amber', 'Address/PIN missing')), text: (r) => (r.ready ? 'Ready' : 'Missing'), sortVal: (r) => (r.ready ? 1 : 0) },
          { key: 'udhaar_balance', label: 'Udhaar', num: true, sortVal: (r) => num(r.udhaar_balance), html: (r) => (num(r.udhaar_balance) > 0 ? `<b class="text-red-700">${rs(r.udhaar_balance)}</b>` : '<span class="text-emerald-700 font-semibold">Clear ✓</span>'), csv: (r) => num(r.udhaar_balance) },
          { key: 'act', label: '', text: () => '', csv: () => '', html: (r) => `<div class="flex justify-end gap-2 flex-wrap">
              <button data-khata="${esc(r.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Khata</button>
              <button data-pay="${esc(r.id)}" ${num(r.udhaar_balance) > 0 ? '' : 'disabled'} class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Jama</button>
              <button data-rem="${esc(r.id)}" ${num(r.udhaar_balance) > 0 && r.phone ? '' : 'disabled'} class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark whitespace-nowrap">WhatsApp Reminder</button>
              <button data-edit="${esc(r.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>
              ${canDelete() ? `<button data-pdel="${esc(r.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>` : ''}</div>` },
        ],
      });
      const byId = (id) => S.parties.find((p) => String(p.id) === String(id));
      root.querySelector('#pt-table').addEventListener('click', (e) => {
        const k = e.target.closest('[data-khata]'); if (k && PK.openLedger) return PK.openLedger(k.dataset.khata);
        const a = e.target.closest('[data-pay]'); if (a) return payForm(byId(a.dataset.pay));
        const r = e.target.closest('[data-rem]'); if (r) return reminder(byId(r.dataset.rem));
        const ed = e.target.closest('[data-edit]'); if (ed) return partyForm(byId(ed.dataset.edit));
        const pd = e.target.closest('[data-pdel]'); if (pd) { const p = byId(pd.dataset.pdel); return confirmBox({
          title: `Delete party – ${p.name}`,
          html: `${num(p.udhaar_balance) > 0 ? `<p class="text-sm text-red-700 font-semibold">Is party ka ${rs(p.udhaar_balance)} udhaar baaki hai!</p>` : ''}<p class="text-sm">Purane bills par party ka naam bana rahega.</p>`,
          onOk: async () => { const d = await PK.db.run(PK.sb.from('parties').delete().eq('id', p.id).select('id')); if (!d.length) throw new Error('Delete blocked — sirf shop owner ya admin'); PK.toast(`${p.name} delete ho gayi`); refreshParties(); },
        }); }
      });
      root.querySelector('#pt-add').onclick = () => partyForm(null);
    },
  });

  const refreshParties = async () => { await PK.loadClientData(); PK.show('parties'); };

  function partyForm(p, after, preset = {}) {   // v67: after(party) + preset { name } when opened from a bill
    const edit = !!p;
    const m = PK.modal({ title: edit ? `Edit – ${p.name}` : 'Nayi Party / Add Party', wide: true, body: `
      <form class="grid sm:grid-cols-2 gap-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Naam / Name</span><input name="name" required class="${PK.cls.input}" value="${esc(p ? p.name : preset.name || '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Mobile</span><input name="phone" inputmode="numeric" class="${PK.cls.input}" value="${esc(p ? p.phone || '' : '')}" placeholder="10 digit"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GSTIN <span class="font-normal text-slate-400">(agar hai)</span></span><input name="gstin" class="${PK.cls.input} uppercase font-mono" maxlength="15" value="${esc(p ? p.gstin || '' : '')}" placeholder="09ABCDE1234F1Z5"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">State</span><select name="state_code" class="${PK.cls.input}">${PK.stateOptions(p && p.state_code)}</select></label>
        <label class="block sm:col-span-2"><span class="block text-sm font-semibold text-slate-600 mb-1">Address</span><input name="address" class="${PK.cls.input}" value="${esc(p ? p.address || '' : '')}" placeholder="Shop / site address"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">City / Place</span><input name="place" class="${PK.cls.input}" value="${esc(p ? p.place || '' : '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Pincode</span><input name="pincode" inputmode="numeric" maxlength="6" class="${PK.cls.input}" value="${esc(p ? p.pincode || '' : '')}"></label>
        ${edit ? '' : `<label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Purana udhaar (₹)</span><input name="udhaar" type="number" min="0" step="any" class="${PK.cls.input}"></label>`}
        <p data-err class="text-sm text-red-700 hidden sm:col-span-2"></p>
        <button class="${PK.cls.btn} sm:col-span-2 bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Save Party'}</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.elements.gstin.oninput = () => { const g = f.elements.gstin.value.toUpperCase(); if (/^\d{2}/.test(g) && !f.elements.state_code.value) f.elements.state_code.value = String(Number(g.slice(0, 2))); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const E = f.elements;
      const row = { name: E.name.value.trim(), phone: E.phone.value.replace(/\D/g, '').slice(-10) || null, gstin: E.gstin.value.trim().toUpperCase() || null,
        address: E.address.value.trim() || null, place: E.place.value.trim() || null, pincode: E.pincode.value.replace(/\D/g, '') || null, state_code: E.state_code.value ? Number(E.state_code.value) : null };
      const bad = [];
      if (!row.name) bad.push('Naam zaroori hai');
      if (row.gstin && !PK.GSTIN_RE.test(row.gstin)) bad.push('GSTIN format galat hai');
      if (row.pincode && !/^\d{6}$/.test(row.pincode)) bad.push('Pincode 6 digit ka hota hai');
      if (bad.length) { err.textContent = bad.join(' · '); err.classList.remove('hidden'); return; }
      f.querySelector('button').disabled = true;
      try {
        if (!edit) {   // v67: the same name twice → open that party instead of a copy
          const same = (PK.state.parties || []).find((x) => String(x.name).trim().toLowerCase() === row.name.toLowerCase());
          if (same) { err.textContent = `“${same.name}” pehle se hai — list se chuniye`; err.classList.remove('hidden'); f.querySelector('button').disabled = false; return; }
        }
        let made = null;
        if (edit) await PK.db.run(PK.sb.from('parties').update(row).eq('id', p.id).select('id'));
        else { const ins = await PK.db.run(PK.sb.from('parties').insert({ ...row, client_id: PK.state.clientId, udhaar_balance: num(E.udhaar.value) }).select('id')); made = ins && ins[0]; }
        m.close(); PK.toast(edit ? 'Party update ho gayi' : `${row.name} add ho gayi`);
        if (after) { await PK.loadClientData(); const id = made ? made.id : edit ? p.id : null; after(id ? (PK.state.parties || []).find((x) => String(x.id) === String(id)) || null : null); }
        else refreshParties();
      } catch (x) { f.querySelector('button').disabled = false; }
    };
  }

  function payForm(p) {
    const m = PK.modal({ title: `Jama – ${p.name}`, body: `
      <form class="space-y-3">
        <p class="text-sm text-slate-600">Baaki udhaar: <b class="text-red-700">${rs(p.udhaar_balance)}</b></p>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Kitne paise aaye? (₹)</span><input name="amt" type="number" min="0" step="any" required class="${PK.cls.input}"></label>
        <div class="flex gap-2">${[500, 1000].map((v) => `<button type="button" data-v="${v}" class="${PK.cls.btnSm} bg-slate-100">${rs(v)}</button>`).join('')}<button type="button" data-v="${num(p.udhaar_balance)}" class="${PK.cls.btnSm} bg-slate-100">Poora</button></div>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Payment save kariye</button>
      </form>` });
    const f = m.el.querySelector('form');
    f.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => (f.elements.amt.value = b.dataset.v)));
    f.onsubmit = async (e) => {
      e.preventDefault();
      const a = num(f.elements.amt.value); if (a <= 0) return;
      f.querySelector('button:not([data-v])').disabled = true;
      try {
        const { data, error } = await PK.sb.rpc('pk_record_payment', { p_client: String(PK.state.clientId), p_invoice: null, p_party_name: p.name, p_amount: a, p_mode: 'cash', p_note: 'Jama (Parties)' });
        if (error) throw new Error(error.message);
        m.close(); PK.toast(`${p.name}: ${rs(a)} jama · baaki ${rs(data.party_udhaar)}`); refreshParties();
      }
      catch (x) { PK.toast(x.message, 'error'); f.querySelector('button:not([data-v])').disabled = false; }
    };
  }

  function reminderText(p, lang) {
    const c = PK.client() || {};
    if (lang === 'hi') return `नमस्ते ${p.name} जी 🙏\n\n${c.business_name} की तरफ़ से विनम्र याद दिलाना था कि आपका ₹${nf(p.udhaar_balance)} का भुगतान बाकी है।\n\nसुविधा अनुसार जल्द भुगतान कर दें — UPI या नकद, दोनों चलेंगे।\n\nधन्यवाद!\n${c.owner_name || ''}, ${c.business_name}`;
    return `Namaste ${p.name} ji 🙏\n\n${c.business_name} ki taraf se ek chhoti si yaad — aapka ${rs(p.udhaar_balance)} ka payment baaki hai.\n\nSuvidha anusaar jaldi bhugtan kar dijiye — UPI ya cash dono chalega.\n\nDhanyavaad!\n${c.owner_name || ''}, ${c.business_name}`;
  }
  function reminder(p) {
    let lang = 'hi';
    const phone = String(p.phone || '').replace(/\D/g, '').slice(-10);
    const m = PK.modal({ title: `Reminder – ${p.name}`, body: `
      <div class="flex gap-2 mb-3"><button data-l="hi" class="${PK.cls.btnSm}">हिंदी</button><button data-l="en" class="${PK.cls.btnSm}">Hinglish</button></div>
      <div class="chatbg rounded-xl p-3"><div class="bg-wa-bubble rounded-xl rounded-tr-sm p-3 shadow-sm">
        <textarea rows="9" class="w-full bg-transparent resize-none text-[15px] focus:outline-none"></textarea>
        <div class="text-[11px] text-slate-500 text-right">To: +91 ${esc(phone)}</div></div></div>
      <div class="flex flex-wrap gap-2 mt-3"><a data-wa class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" target="_blank" rel="noopener">Open in WhatsApp</a>
        <button data-copy class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Copy message</button></div>` });
    const ta = m.el.querySelector('textarea'), wa = m.el.querySelector('[data-wa]');
    const setLang = (l) => { lang = l; ta.value = reminderText(p, l); upd(); m.el.querySelectorAll('[data-l]').forEach((b) => (b.className = `${PK.cls.btnSm} ${b.dataset.l === l ? 'bg-ink text-white' : 'bg-slate-100'}`)); };
    const upd = () => { wa.href = `https://wa.me/91${phone}?text=${encodeURIComponent(ta.value)}`; };
    ta.oninput = upd;
    m.el.querySelectorAll('[data-l]').forEach((b) => (b.onclick = () => setLang(b.dataset.l)));
    m.el.querySelector('[data-copy]').onclick = async (e) => { try { await navigator.clipboard.writeText(ta.value); e.target.textContent = 'Copied ✓'; } catch (x) { e.target.textContent = 'Copy blocked'; } };
    setLang('hi');
  }
})(window.PK);
