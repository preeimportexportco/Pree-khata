/* =====================================================================
   Pree Khata — history.js (v13) · History tab (below Reports)
   One timeline of the shop: bills (sales), payments, and what was ADDED or CHANGED
   — new item / party / godown, stock added or reduced, rate changes, items and bills deleted —
   with WHEN and BY WHOM.  Filters: type, date range, party, godown, search.
   Bills: dekho · PDF · edit · delete (same permissions as Live Bills).  Items: edit · delete.
   Adds / changes come from public.pk_history (v13-upgrade.sql — written by the database itself).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;
  const H = { type: 'all', from: null, to: null, party: '', wh: 'all', q: '' };
  let last = null;          // { key, bills, hist, pays, histErr }

  const TYPES = [['all', 'Sab'], ['add', '➕ Add'], ['sale', '🧾 Sale'], ['pay', '💰 Payment'], ['change', '✎ Badlav / Delete']];
  const KIND = {
    item_add: { g: 'add', icon: '📦', t: 'Naya item add', tone: 'green' },
    stock_add: { g: 'add', icon: '⬆️', t: 'Stock add (maal aaya)', tone: 'green' },
    party_add: { g: 'add', icon: '👤', t: 'Nayi party', tone: 'green' },
    godown_add: { g: 'add', icon: '🏬', t: 'Naya godown', tone: 'green' },
    stock_less: { g: 'change', icon: '⬇️', t: 'Stock kam kiya', tone: 'amber' },
    item_edit: { g: 'change', icon: '✎', t: 'Item badla', tone: 'amber' },
    item_delete: { g: 'change', icon: '🗑', t: 'Item delete', tone: 'red' },
    bill_delete: { g: 'change', icon: '🗑', t: 'Bill delete', tone: 'red' },
  };
  const TONE = { green: 'bg-emerald-50 border-emerald-200', amber: 'bg-amber-50 border-amber-200', red: 'bg-red-50 border-red-200', blue: 'bg-sky-50 border-sky-200', gray: 'bg-white border-slate-200' };
  const iso = (ymd) => new Date(`${ymd}T00:00:00`).toISOString();
  const tm = (v) => { try { return new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  const dayKey = (v) => PK.u.ymd(new Date(v));
  const dayLabel = (k) => (k === PK.u.today() ? 'Aaj' : k === PK.u.addDays(PK.u.today(), -1) ? 'Kal' : PK.u.fmtDate(`${k}T12:00:00`));
  const LBL = { name: 'Naam', rate: 'Rate', gst: 'GST %', unit: 'Unit', godown: 'Godown', hsn: 'HSN', stock: 'Stock' };
  const changeText = (d) => Object.entries(d || {}).filter(([k]) => LBL[k]).map(([k, v]) => `${LBL[k]}: ${Array.isArray(v) ? `${v[0] ?? '—'} → ${v[1] ?? '—'}` : v}`).join(' · ');

  async function load(force) {
    const c = PK.client(); if (!c) return null;
    const key = `${c.id}|${H.from}|${H.to}`;
    if (!force && last && last.key === key) return last;
    const [gte, lt] = PK.dateBounds(H.from, H.to), a = iso(H.from), b = iso(PK.u.addDays(H.to, 1));
    const [bills, pays, hist] = await Promise.all([
      PK.db.all(() => PK.sb.from('bills').select('*').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date', { ascending: false }), 5000),
      PK.sb.from('payments').select('id,party_name,invoice_no,amount,mode,note,created_at,created_by_name').eq('client_id', c.id).gte('created_at', a).lt('created_at', b).order('created_at', { ascending: false }).limit(2000),
      PK.sb.from('pk_history').select('*').eq('client_id', c.id).gte('at', a).lt('at', b).order('at', { ascending: false }).limit(3000),
    ]);
    last = { key, bills, pays: pays.data || [], hist: hist.error ? [] : hist.data || [], histErr: hist.error ? hist.error.message : null };
    return last;
  }

  /** everything → one list of entries (newest first) */
  function entries(D) {
    const out = [];
    const groups = new Map();
    for (const r of D.bills) { const k = r.invoice_no || `id:${r.id}`; (groups.get(k) || groups.set(k, []).get(k)).push(r); }
    for (const rows of groups.values()) {
      const g = PK.invoice.group(rows), r0 = rows[0];
      const st = r0.payment_status || (PK.u.isCash(r0.whatsapp_message) ? 'paid' : 'udhaar');
      const ed = rows.find((r) => r.edited_at);
      out.push({ g: 'sale', at: r0.sale_date, icon: '🧾', tone: 'blue', title: `Bill ${g.invoice_no || ''} · ${g.party_name || ''}`,
        sub: rows.map((r) => `${PK.qtyU(r)} ${r.item_name}`).join(', '), amount: g.total, party: g.party_name, whs: [...new Set(rows.map((r) => String(r.warehouse_id)))],
        whName: [...new Set(rows.map((r) => r.warehouse_name || PK.whName(r.warehouse_id)))].join(', '), by: g.by,
        badge: st === 'paid' ? ['green', 'Paid'] : st === 'partial' ? ['amber', 'Thoda baaki'] : ['red', 'Udhaar'],
        note: ed ? `✎ Badla: ${PK.u.fmtDate(ed.edited_at)} ${tm(ed.edited_at)}${ed.edited_by_name ? ` · ${ed.edited_by_name}` : ''}` : '',
        text: `${g.invoice_no} ${g.party_name} ${rows.map((r) => r.item_name).join(' ')} ${g.by || ''}`, bill: g });
      if (ed) out.push({ g: 'change', at: ed.edited_at, icon: '✎', tone: 'amber', title: `Bill ${g.invoice_no || ''} badla · ${g.party_name || ''}`, sub: rows.map((r) => `${PK.qtyU(r)} ${r.item_name}`).join(', '),
        amount: g.total, party: g.party_name, whs: [...new Set(rows.map((r) => String(r.warehouse_id)))], whName: '', by: ed.edited_by_name, text: `${g.invoice_no} ${g.party_name} ${ed.edited_by_name || ''}`, bill: g, mirror: true });
    }
    for (const p of D.pays) out.push({ g: 'pay', at: p.created_at, icon: '💰', tone: 'green', title: `Payment mila · ${p.party_name || ''}`, sub: `${String(p.mode || 'cash').toUpperCase()}${p.invoice_no ? ` · bill ${p.invoice_no}` : ''}${p.note ? ` · ${p.note}` : ''}`,
      amount: num(p.amount), party: p.party_name, whs: [], whName: '', by: p.created_by_name, text: `${p.party_name} ${p.invoice_no || ''} ${p.created_by_name || ''}` });
    for (const h of D.hist) {
      const k = KIND[h.kind] || { g: 'change', icon: '•', t: h.kind, tone: 'gray' };
      const d = h.detail || {};
      let sub = '';
      if (h.kind === 'item_add') sub = `Opening stock ${nf(h.qty)} ${h.unit || ''} · ${rs(h.rate)} / ${h.unit || 'unit'}`;
      else if (h.kind === 'stock_add' || h.kind === 'stock_less') sub = `${num(h.qty) > 0 ? '+' : ''}${nf(h.qty)} ${h.unit || ''} · ab ${nf((d.stock || [])[1])}`;
      else if (h.kind === 'item_edit') sub = changeText(d);
      else if (h.kind === 'item_delete') sub = `Stock tha ${nf(h.qty)} ${h.unit || ''}`;
      else if (h.kind === 'party_add') sub = [d.phone, d.gstin].filter(Boolean).join(' · ');
      else if (h.kind === 'godown_add') sub = d.location || '';
      else if (h.kind === 'bill_delete') sub = (d.lines || []).map((l) => `${nf(l.qty)} ${l.item}`).join(', ');
      out.push({ g: k.g, at: h.at, icon: k.icon, tone: k.tone, title: `${k.t} · ${h.kind === 'bill_delete' ? `${h.name} · ${h.party_name || ''}` : h.name || ''}`, sub,
        amount: h.kind === 'bill_delete' ? num(h.amount) : null, party: h.party_name, whs: h.warehouse_id ? [String(h.warehouse_id)] : [], whName: h.warehouse_name || '', by: h.by_name,
        text: `${h.name} ${h.party_name || ''} ${h.by_name || ''} ${sub}`, hist: h });
    }
    return out.sort((x, y) => new Date(y.at) - new Date(x.at));
  }

  function filtered(list) {
    const q = H.q.trim().toLowerCase(), pq = H.party.trim().toLowerCase();
    return list.filter((e) => (H.type === 'all' || e.g === H.type)
      && (H.wh === 'all' || e.whs.includes(H.wh))
      && (!pq || String(e.party || '').toLowerCase().includes(pq))
      && (!q || String(e.text || '').toLowerCase().includes(q)));
  }

  function rowHTML(e, i) {
    const acts = [];
    if (e.bill) {
      const g = e.bill;
      acts.push(`<button type="button" data-h-view="${i}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">👁 Dekho</button>`);
      if (g.invoice_no) acts.push(`<button type="button" data-h-pdf="${i}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">📄 PDF</button>`);
      if (PK.invoice.can('edit', g)) acts.push(`<button type="button" data-h-edit="${i}" class="${PK.cls.btnSm} bg-sky-50 text-sky-800 hover:bg-sky-100">✎ Edit</button>`);
      if (PK.invoice.can('delete', g)) acts.push(`<button type="button" data-h-del="${i}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">🗑 Delete</button>`);
    } else if (e.hist && /^(item_add|item_edit|stock_add|stock_less)$/.test(e.hist.kind)) {
      const it = (PK.state.items || []).find((x) => String(x.id) === String(e.hist.ref_id));
      if (it) {
        acts.push(`<button type="button" data-h-iedit="${i}" class="${PK.cls.btnSm} bg-sky-50 text-sky-800 hover:bg-sky-100">✎ Edit item</button>`);
        if (PK.itemTools && PK.itemTools.canDelete()) acts.push(`<button type="button" data-h-idel="${i}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">🗑 Delete item</button>`);
      } else acts.push('<span class="text-[11px] text-slate-400">item ab stock mein nahi</span>');
    } else if (e.hist && e.hist.kind === 'party_add') acts.push(`<button type="button" data-h-go="parties" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Parties mein dekho</button>`);
    return `<li class="rounded-xl border ${TONE[e.tone] || TONE.gray} p-2.5 sm:p-3" data-h-row="${i}">
      <div class="flex items-start gap-2">
        <span class="text-lg leading-none mt-0.5" aria-hidden="true">${e.icon}</span>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap justify-between gap-x-2"><b class="break-words">${esc(e.title)}</b>${e.amount !== null && e.amount !== undefined ? `<b class="whitespace-nowrap">${rs(e.amount)}</b>` : ''}</div>
          ${e.sub ? `<div class="text-sm text-slate-700 break-words">${esc(e.sub)}</div>` : ''}
          <div class="text-[11px] text-slate-500 mt-0.5">${esc(tm(e.at))}${e.whName ? ` · ${esc(e.whName)}` : ''}${e.by ? ` · ${esc(e.by)}` : ''}${e.badge ? ` ${PK.badge(e.badge[0], e.badge[1])}` : ''}</div>
          ${e.note ? `<div class="text-[11px] text-amber-800 mt-0.5">${esc(e.note)}</div>` : ''}
          ${acts.length ? `<div class="flex flex-wrap gap-1.5 mt-2">${acts.join('')}</div>` : ''}
        </div></div></li>`;
  }

  PK.register('history', {
    async render(root) {
      if (!H.from) { H.to = PK.u.today(); H.from = PK.u.addDays(H.to, -6); }
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6 text-slate-500">Pehle client chuniye (Super Admin → Login as Client).</div>`; return; }
      const S = PK.state;
      root.innerHTML = `
        <div class="space-y-4">
          <div><h1 class="font-head text-3xl font-extrabold leading-none">History</h1><p class="text-sm text-slate-500 mt-1">Kya kab add hua, kaunse bill bane, kisne kiya — filter lagaiye, edit / delete kariye</p></div>
          <div class="${PK.cls.card} p-3 sm:p-4 space-y-3">
            <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Type">${TYPES.map(([k, l]) => `<button type="button" role="tab" data-h-type="${k}" aria-selected="${H.type === k}" class="${PK.cls.btnSm} ${H.type === k ? 'bg-wa text-white' : 'bg-slate-100 hover:bg-slate-200'}">${l}</button>`).join('')}</div>
            <div class="grid gap-2 grid-cols-2 md:grid-cols-6 items-end">
              <label><span class="block text-xs font-semibold text-slate-500 mb-1">From</span><input type="date" data-h-f="from" class="${PK.cls.input}" value="${esc(H.from)}"></label>
              <label><span class="block text-xs font-semibold text-slate-500 mb-1">To</span><input type="date" data-h-f="to" class="${PK.cls.input}" value="${esc(H.to)}"></label>
              <label><span class="block text-xs font-semibold text-slate-500 mb-1">Party</span><div class="relative" data-ta-host><input data-h-f="party" data-ta="party" autocomplete="off" class="${PK.cls.input}" placeholder="Party ka naam" value="${esc(H.party)}"></div></label>
              <label><span class="block text-xs font-semibold text-slate-500 mb-1">Godown</span><select data-h-f="wh" class="${PK.cls.input}"><option value="all">Sab godown</option>${S.warehouses.map((w) => `<option value="${esc(w.id)}" ${String(w.id) === H.wh ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
              <label class="col-span-2 md:col-span-1"><span class="block text-xs font-semibold text-slate-500 mb-1">Search</span><input data-h-f="q" class="${PK.cls.input}" placeholder="Item, bill no., staff" value="${esc(H.q)}"></label>
              <div class="col-span-2 md:col-span-1 flex flex-wrap gap-1.5">${[['Aaj', 0, 0], ['Kal', 1, 1], ['7 din', 6, 0], ['30 din', 29, 0]].map(([l, a, b]) => `<button type="button" data-h-range="${a},${b}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">${l}</button>`).join('')}</div>
            </div>
          </div>
          <div id="h-sum" class="grid grid-cols-2 md:grid-cols-4 gap-2"></div>
          <div id="h-body" class="text-slate-400">Loading…</div>
        </div>`;
      const body = root.querySelector('#h-body');
      let list = [], shown = [];
      const draw = () => {
        shown = filtered(list);
        const sales = shown.filter((e) => e.g === 'sale' && !e.mirror), pays = shown.filter((e) => e.g === 'pay'), adds = shown.filter((e) => e.g === 'add'), ch = shown.filter((e) => e.g === 'change');
        root.querySelector('#h-sum').innerHTML = [['Bills', `${nf(sales.length)} · ${rs(r2(sales.reduce((s, e) => s + num(e.amount), 0)))}`], ['Payments', `${nf(pays.length)} · ${rs(r2(pays.reduce((s, e) => s + num(e.amount), 0)))}`], ['Add hue', nf(adds.length)], ['Badlav / Delete', nf(ch.length)]]
          .map(([l, v]) => `<div class="${PK.cls.card} px-3 py-2"><div class="text-[11px] font-semibold text-slate-500">${l}</div><div class="font-bold text-sm sm:text-base">${v}</div></div>`).join('');
        if (!shown.length) { body.innerHTML = `<div class="${PK.cls.card} p-8 text-center text-slate-500">Is filter mein kuch nahi mila.${last && last.histErr ? '<br><span class="text-xs">(Add / badlav ki history ke liye v13 SQL chahiye)</span>' : ''}</div>`; return; }
        const days = new Map();
        shown.forEach((e, i) => { const k = dayKey(e.at); (days.get(k) || days.set(k, []).get(k)).push([e, i]); });
        body.innerHTML = `<div class="flex justify-end mb-2"><button type="button" data-h-csv class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Export CSV</button></div>
          ${[...days.entries()].map(([k, arr]) => `<section class="mb-4"><h2 class="sticky top-0 z-[1] bg-slate-50/95 py-1 text-xs font-bold uppercase tracking-wide text-slate-500">${esc(dayLabel(k))} · ${nf(arr.length)}</h2>
            <ul class="space-y-2">${arr.map(([e, i]) => rowHTML(e, i)).join('')}</ul></section>`).join('')}
          ${last && last.histErr ? '<p class="text-xs text-amber-700">Add / badlav ki history ke liye Supabase mein v13-upgrade.sql chalana hai.</p>' : ''}`;
      };
      const reload = async (force = true) => {
        try { list = entries(await load(force)); draw(); }
        catch (e) { body.innerHTML = `<div class="${PK.cls.card} p-6 text-red-700">History load nahi hui: ${esc(e.message || e)}</div>`; }
      };
      const f = (n) => root.querySelector(`[data-h-f="${n}"]`);
      const dates = () => { let a = f('from').value || H.from, b = f('to').value || H.to; if (a > b) [a, b] = [b, a]; H.from = a; H.to = b; f('from').value = a; f('to').value = b; body.innerHTML = '<p class="text-slate-400">Loading…</p>'; reload(false); };
      f('from').onchange = dates; f('to').onchange = dates;
      f('wh').onchange = () => { H.wh = f('wh').value; draw(); };
      f('q').oninput = PK.u.debounce(() => { H.q = f('q').value; draw(); }, 200);
      f('party').oninput = PK.u.debounce(() => { H.party = f('party').value; draw(); }, 200);
      f('party').addEventListener('pk-pick', (ev) => { H.party = ev.detail.name; f('party').value = ev.detail.name; draw(); });
      root.addEventListener('click', async (ev) => {
        const t = ev.target;
        const ty = t.closest('[data-h-type]');
        if (ty) { H.type = ty.dataset.hType; root.querySelectorAll('[data-h-type]').forEach((b) => { const on = b.dataset.hType === H.type; b.setAttribute('aria-selected', on); b.classList.toggle('bg-wa', on); b.classList.toggle('text-white', on); b.classList.toggle('bg-slate-100', !on); }); return draw(); }
        const rg = t.closest('[data-h-range]');
        if (rg) { const [a, b] = rg.dataset.hRange.split(',').map(Number); f('from').value = PK.u.addDays(PK.u.today(), -a); f('to').value = PK.u.addDays(PK.u.today(), -b); return dates(); }
        if (t.closest('[data-h-csv]')) return PK.u.downloadCSV(`history-${H.from}-to-${H.to}.csv`, [
          { label: 'Date', csv: (e) => PK.u.fmtDate(e.at) }, { label: 'Time', csv: (e) => tm(e.at) }, { label: 'Type', csv: (e) => (TYPES.find(([k]) => k === e.g) || [])[1] || e.g },
          { label: 'Kya', csv: (e) => e.title }, { label: 'Details', csv: (e) => e.sub || '' }, { label: 'Amount', csv: (e) => (e.amount === null || e.amount === undefined ? '' : r2(e.amount)) },
          { label: 'Godown', csv: (e) => e.whName || '' }, { label: 'Kisne', csv: (e) => e.by || '' }], shown);
        const go = t.closest('[data-h-go]'); if (go) return PK.show(go.dataset.hGo);
        const pick = (attr) => { const b = t.closest(`[${attr}]`); return b ? shown[Number(b.getAttribute(attr))] : null; };
        let e;
        if ((e = pick('data-h-view'))) return PK.showInvoice(e.bill.rows);
        if ((e = pick('data-h-pdf'))) {
          const w = window.open('', '_blank');
          try { const r = await PK.api('bill-pdf', { action: 'link', invoice_no: e.bill.invoice_no, client_id: String(c.id) }); if (w) w.location.href = r.url; }
          catch (x) { if (w) w.close(); PK.toast(x.message || 'PDF nahi bana', 'error'); }
          return;
        }
        if ((e = pick('data-h-edit'))) return PK.invoice.edit(e.bill, () => reload(true));
        if ((e = pick('data-h-del'))) return PK.invoice.remove(e.bill, () => reload(true));
        const item = (x) => (PK.state.items || []).find((i) => String(i.id) === String(x.hist.ref_id));
        if ((e = pick('data-h-iedit'))) { const it = item(e); if (it) PK.itemTools.edit(it, () => reload(true)); return; }
        if ((e = pick('data-h-idel'))) { const it = item(e); if (it) PK.itemTools.remove(it, () => reload(true)); return; }
      });
      await reload(false);
    },
  });
  PK.on('bill:saved', () => { last = null; });
})(window.PK);
