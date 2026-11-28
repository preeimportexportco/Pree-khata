/* =====================================================================
   Pree Khata — masters.js
   1) Stock & Warehouses: add warehouse, add/edit item (with HSN / UQC), "+ Maal aaya" restock
   2) Parties / Udhaar: add/edit party (GSTIN, address, pincode, state for E-Way), jama, WhatsApp reminder
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;
  const dataTable = PK.dataTable;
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
          { key: 'hsn_code', label: 'HSN', html: (r) => (r.hsn_code ? esc(r.hsn_code) : '<span class="text-amber-700 text-xs font-semibold">HSN daaliye</span>'), text: (r) => r.hsn_code || '' },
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
          <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">HSN code <span class="font-normal text-stone-400">(E-Way ke liye)</span></span><input name="hsn_code" inputmode="numeric" pattern="\\d{4,8}" class="${PK.cls.input}" value="${esc(item ? item.hsn_code || '' : '')}" placeholder="e.g. 2523"></label>
          <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">GST unit (UQC)</span><select name="uqc" class="${PK.cls.input}"><option value="">Auto from unit</option>${PK.C.UQCS.map((x) => `<option>${x}</option>`).join('')}</select></label>
          ${edit ? '' : `<label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Opening stock</span><input name="stock" type="number" min="0" step="any" required class="${PK.cls.input}"></label>`}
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
      if (!row.name || row.rate <= 0) return PK.toast('Naam aur rate bharna zaroori hai', 'warn');
      if (row.hsn_code && !/^\d{4,8}$/.test(row.hsn_code)) return PK.toast('HSN 4 se 8 digit ka hota hai', 'warn');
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
              <p class="text-sm text-stone-500 mt-1">${esc(c.business_name)} · Kul udhaar <b class="text-red-700">${rs(total)}</b> · ${nf(S.parties.length)} parties</p></div>
            <button id="pt-add" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">+ Add Party</button>
          </div>
          <section class="${PK.cls.card} p-3 sm:p-5"><div id="pt-table"></div></section>
        </div>`;
      const rows = S.parties.map((p) => ({ ...p, ready: !!(p.address && p.place && /^\d{6}$/.test(String(p.pincode || '')) && (p.state_code || p.gstin)) }));
      dataTable(root.querySelector('#pt-table'), {
        id: 'parties', rows, csvName: `parties-${PK.u.today()}.csv`, empty: 'Koi party nahi. "+ Add Party" dabaiye.',
        cols: [
          { key: 'name', label: 'Party / Grahak', html: (r) => `<b>${esc(r.name)}</b>${r.gstin ? `<div class="text-xs text-stone-500 font-mono">${esc(r.gstin)}</div>` : ''}`, text: (r) => r.name },
          { key: 'phone', label: 'Phone', fmt: (v) => v || '—' },
          { key: 'place', label: 'City', fmt: (v, r) => [r.place, r.pincode].filter(Boolean).join(' · ') || '—', text: (r) => `${r.place || ''} ${r.pincode || ''}` },
          { key: 'ready', label: 'E-Way details', html: (r) => (r.ready ? PK.badge('green', 'Ready') : PK.badge('amber', 'Address/PIN missing')), text: (r) => (r.ready ? 'Ready' : 'Missing'), sortVal: (r) => (r.ready ? 1 : 0) },
          { key: 'udhaar_balance', label: 'Udhaar', num: true, sortVal: (r) => num(r.udhaar_balance), html: (r) => (num(r.udhaar_balance) > 0 ? `<b class="text-red-700">${rs(r.udhaar_balance)}</b>` : '<span class="text-emerald-700 font-semibold">Clear ✓</span>'), csv: (r) => num(r.udhaar_balance) },
          { key: 'act', label: '', text: () => '', csv: () => '', html: (r) => `<div class="flex justify-end gap-2 flex-wrap">
              <button data-pay="${esc(r.id)}" ${num(r.udhaar_balance) > 0 ? '' : 'disabled'} class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Jama</button>
              <button data-rem="${esc(r.id)}" ${num(r.udhaar_balance) > 0 && r.phone ? '' : 'disabled'} class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark whitespace-nowrap">WhatsApp Reminder</button>
              <button data-edit="${esc(r.id)}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Edit</button></div>` },
        ],
      });
      const byId = (id) => S.parties.find((p) => String(p.id) === String(id));
      root.querySelector('#pt-table').addEventListener('click', (e) => {
        const a = e.target.closest('[data-pay]'); if (a) return payForm(byId(a.dataset.pay));
        const r = e.target.closest('[data-rem]'); if (r) return reminder(byId(r.dataset.rem));
        const ed = e.target.closest('[data-edit]'); if (ed) return partyForm(byId(ed.dataset.edit));
      });
      root.querySelector('#pt-add').onclick = () => partyForm(null);
    },
  });

  const refreshParties = async () => { await PK.loadClientData(); PK.show('parties'); };

  function partyForm(p) {
    const edit = !!p;
    const m = PK.modal({ title: edit ? `Edit – ${p.name}` : 'Nayi Party / Add Party', wide: true, body: `
      <form class="grid sm:grid-cols-2 gap-3">
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Naam / Name</span><input name="name" required class="${PK.cls.input}" value="${esc(p ? p.name : '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Mobile</span><input name="phone" inputmode="numeric" class="${PK.cls.input}" value="${esc(p ? p.phone || '' : '')}" placeholder="10 digit"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">GSTIN <span class="font-normal text-stone-400">(agar hai)</span></span><input name="gstin" class="${PK.cls.input} uppercase font-mono" maxlength="15" value="${esc(p ? p.gstin || '' : '')}" placeholder="09ABCDE1234F1Z5"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">State</span><select name="state_code" class="${PK.cls.input}">${PK.stateOptions(p && p.state_code)}</select></label>
        <label class="block sm:col-span-2"><span class="block text-sm font-semibold text-stone-600 mb-1">Address</span><input name="address" class="${PK.cls.input}" value="${esc(p ? p.address || '' : '')}" placeholder="Shop / site address"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">City / Place</span><input name="place" class="${PK.cls.input}" value="${esc(p ? p.place || '' : '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Pincode</span><input name="pincode" inputmode="numeric" maxlength="6" class="${PK.cls.input}" value="${esc(p ? p.pincode || '' : '')}"></label>
        ${edit ? '' : `<label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Purana udhaar (₹)</span><input name="udhaar" type="number" min="0" step="any" class="${PK.cls.input}"></label>`}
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
        if (edit) await PK.db.run(PK.sb.from('parties').update(row).eq('id', p.id).select('id'));
        else await PK.db.run(PK.sb.from('parties').insert({ ...row, client_id: PK.state.clientId, udhaar_balance: num(E.udhaar.value) }));
        m.close(); PK.toast(edit ? 'Party update ho gayi' : `${row.name} add ho gayi`); refreshParties();
      } catch (x) { f.querySelector('button').disabled = false; }
    };
  }

  function payForm(p) {
    const m = PK.modal({ title: `Jama – ${p.name}`, body: `
      <form class="space-y-3">
        <p class="text-sm text-stone-600">Baaki udhaar: <b class="text-red-700">${rs(p.udhaar_balance)}</b></p>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Kitne paise aaye? (₹)</span><input name="amt" type="number" min="0" step="any" required class="${PK.cls.input}"></label>
        <div class="flex gap-2">${[500, 1000].map((v) => `<button type="button" data-v="${v}" class="${PK.cls.btnSm} bg-stone-100">${rs(v)}</button>`).join('')}<button type="button" data-v="${num(p.udhaar_balance)}" class="${PK.cls.btnSm} bg-stone-100">Poora</button></div>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Payment save kariye</button>
      </form>` });
    const f = m.el.querySelector('form');
    f.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => (f.elements.amt.value = b.dataset.v)));
    f.onsubmit = async (e) => {
      e.preventDefault();
      const a = num(f.elements.amt.value); if (a <= 0) return;
      f.querySelector('button:not([data-v])').disabled = true;
      try { const left = await PK.db.adjust('parties', p.id, 'udhaar_balance', -a, { min: 0, clamp: true }); m.close(); PK.toast(`${p.name}: ${rs(a)} jama · baaki ${rs(left)}`); refreshParties(); }
      catch (x) { f.querySelector('button:not([data-v])').disabled = false; }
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
        <div class="text-[11px] text-stone-500 text-right">To: +91 ${esc(phone)}</div></div></div>
      <div class="flex flex-wrap gap-2 mt-3"><a data-wa class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" target="_blank" rel="noopener">Open in WhatsApp</a>
        <button data-copy class="${PK.cls.btn} bg-stone-100 hover:bg-stone-200">Copy message</button></div>` });
    const ta = m.el.querySelector('textarea'), wa = m.el.querySelector('[data-wa]');
    const setLang = (l) => { lang = l; ta.value = reminderText(p, l); upd(); m.el.querySelectorAll('[data-l]').forEach((b) => (b.className = `${PK.cls.btnSm} ${b.dataset.l === l ? 'bg-ink text-white' : 'bg-stone-100'}`)); };
    const upd = () => { wa.href = `https://wa.me/91${phone}?text=${encodeURIComponent(ta.value)}`; };
    ta.oninput = upd;
    m.el.querySelectorAll('[data-l]').forEach((b) => (b.onclick = () => setLang(b.dataset.l)));
    m.el.querySelector('[data-copy]').onclick = async (e) => { try { await navigator.clipboard.writeText(ta.value); e.target.textContent = 'Copied ✓'; } catch (x) { e.target.textContent = 'Copy blocked'; } };
    setLang('hi');
  }
})(window.PK);
