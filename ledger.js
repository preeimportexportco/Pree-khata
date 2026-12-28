/* =====================================================================
   Pree Khata — ledger.js (build 40)
   Ledger page, two tabs:
   1) Party ledger — every party has its own khata: each bill (debit), each payment (credit),
      each manual "udhaar jodo", date-wise with a running balance. Opening balance for the
      period is worked out backwards from today's balance, so it always matches the
      Parties page. Share on WhatsApp, print / save as PDF, CSV.
   2) Profit / Loss — sale (bina GST) minus cost (qty × kharid rate) for any date range:
      totals, item-wise, party-wise and day-wise. Lines whose item has no kharid rate are
      counted apart (not guessed). Owner / Super Admin only.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;
  const L = { tab: 'party', party: null, from: null, to: null, q: '', pl: 'item' };
  const fyStart = () => { const t = PK.u.today(), y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)); return `${m >= 4 ? y : y - 1}-04-01`; };
  const canPL = () => PK.isAdmin() || PK.isOwner();
  const like = (s) => String(s || '').replace(/[%_\\]/g, (ch) => `\\${ch}`);
  const dKey = (v) => String(v || '').slice(0, 10);
  const when = (v) => { const s = String(v || ''); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s; };
  const fmt = (v) => PK.u.fmtDate(when(v));
  const day = (v) => new Date(`${dKey(v)}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  /* ---------- party ledger data ---------- */
  async function partyRows(c, p) {
    const [gte] = PK.dateBounds(L.from, L.to), a = new Date(`${L.from}T00:00:00`).toISOString();
    const [bills, pays, adds] = await Promise.all([
      PK.db.all(() => PK.sb.from('bills').select('invoice_no,sale_date,total_amount,gst_amount,item_name,qty,party_name').eq('client_id', c.id).ilike('party_name', like(p.name)).gte('sale_date', gte).order('sale_date'), 20000),
      PK.db.all(() => PK.sb.from('payments').select('id,invoice_no,amount,mode,note,created_at').eq('client_id', c.id).ilike('party_name', like(p.name)).gte('created_at', a).order('created_at'), 20000),
      PK.sb.from('pk_udhaar_log').select('id,amount,note,created_at').eq('client_id', c.id).ilike('party_name', like(p.name)).gte('created_at', a).order('created_at').limit(5000),
    ]);
    const inv = new Map();
    for (const b of bills) {
      const k = b.invoice_no || `${b.sale_date}`;
      const g = inv.get(k) || inv.set(k, { at: when(b.sale_date), invoice_no: b.invoice_no, total: 0, items: [] }).get(k);
      g.total += num(b.total_amount); g.items.push(`${nf(b.qty)} ${b.item_name}`);
    }
    const out = [];
    for (const g of inv.values()) out.push({ at: g.at, ord: 0, kind: 'bill', text: `Bill ${g.invoice_no || ''}`, sub: g.items.join(', '), dr: r2(g.total), cr: 0 });
    for (const y of pays) out.push({ at: y.created_at, ord: 1, kind: 'pay', text: `Payment mila · ${String(y.mode || 'cash').toUpperCase()}`, sub: [y.invoice_no ? `bill ${y.invoice_no}` : '', y.note || ''].filter(Boolean).join(' · '), dr: 0, cr: r2(num(y.amount)) });
    for (const u of (adds.error ? [] : adds.data || [])) out.push({ at: u.created_at, ord: 0, kind: 'add', text: 'Udhaar joda', sub: u.note || '', dr: r2(num(u.amount)), cr: 0 });
    out.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.ord - y.ord));
    // opening at "from" = today's balance − everything that happened since "from"
    const dr = out.reduce((s, e) => s + e.dr, 0), cr = out.reduce((s, e) => s + e.cr, 0);
    const opening = r2(num(p.udhaar_balance) - dr + cr);
    let bal = opening;
    const shown = [];
    for (const e of out) { bal = r2(bal + e.dr - e.cr); if (dKey(e.at) <= L.to) shown.push({ ...e, bal }); }
    const closing = shown.length ? shown[shown.length - 1].bal : opening;
    return { opening, closing, rows: shown, now: num(p.udhaar_balance), logMissing: !!adds.error };
  }

  function statementText(c, p, D) {
    const lines = D.rows.map((e) => `${fmt(e.at)} · ${e.text}${e.dr ? ` · +${rs(e.dr)}` : ''}${e.cr ? ` · −${rs(e.cr)}` : ''} · bal ${rs(e.bal)}`);
    return `*${c.business_name || ''}*\nKhata: ${p.name}\n${day(L.from)} se ${day(L.to)}\n\nOpening: ${rs(D.opening)}\n${lines.join('\n')}\n\n*Baaki: ${rs(D.closing)}*\n\nDhanyavaad!`;
  }

  function printLedger(c, p, D) {
    const w = window.open('', '_blank');
    if (!w) return PK.toast('Popup band hai — browser mein popup allow kariye', 'warn');
    const row = (e) => `<tr><td>${esc(fmt(e.at))}</td><td>${esc(e.text)}<div class="s">${esc(e.sub || '')}</div></td><td class="n">${e.dr ? esc(rs(e.dr)) : ''}</td><td class="n">${e.cr ? esc(rs(e.cr)) : ''}</td><td class="n"><b>${esc(rs(e.bal))}</b></td></tr>`;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Khata – ${esc(p.name)}</title><style>
      body{font-family:Arial,sans-serif;margin:24px;color:#111}h1{margin:0;font-size:20px}h2{margin:4px 0 0;font-size:15px;font-weight:normal;color:#444}
      table{width:100%;border-collapse:collapse;margin-top:14px;font-size:12px}th,td{border:1px solid #ccc;padding:6px;text-align:left;vertical-align:top}
      th{background:#f1f5f9}.n{text-align:right;white-space:nowrap}.s{color:#666;font-size:11px}tfoot td{font-weight:bold;background:#f8fafc}</style></head><body>
      <h1>${esc(c.business_name || '')}</h1><h2>Party ledger: <b>${esc(p.name)}</b>${p.phone ? ` · ${esc(p.phone)}` : ''} · ${esc(day(L.from))} – ${esc(day(L.to))}</h2>
      <table><thead><tr><th>Date</th><th>Detail</th><th class="n">Bill / Udhaar (+)</th><th class="n">Payment (−)</th><th class="n">Balance</th></tr></thead>
      <tbody><tr><td>${esc(day(L.from))}</td><td><b>Opening balance</b></td><td></td><td></td><td class="n"><b>${esc(rs(D.opening))}</b></td></tr>${D.rows.map(row).join('')}</tbody>
      <tfoot><tr><td colspan="2">Closing balance</td><td class="n">${esc(rs(D.rows.reduce((s, e) => s + e.dr, 0)))}</td><td class="n">${esc(rs(D.rows.reduce((s, e) => s + e.cr, 0)))}</td><td class="n">${esc(rs(D.closing))}</td></tr></tfoot></table>
      </body></html>`);
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* print not available */ } }, 300);
  }

  async function partyTab(body, c) {
    const S = PK.state;
    const q = L.q.trim().toLowerCase();
    const list = S.parties.filter((p) => !q || `${p.name} ${p.phone || ''}`.toLowerCase().includes(q)).sort((a, b) => num(b.udhaar_balance) - num(a.udhaar_balance) || String(a.name).localeCompare(String(b.name)));
    const p = L.party ? S.parties.find((x) => String(x.id) === String(L.party)) : null;
    body.innerHTML = `
      <div class="grid lg:grid-cols-[300px_1fr] gap-4">
        <aside class="space-y-2 ${p ? 'hidden lg:block' : ''}">
          <input data-lq class="${PK.cls.input}" placeholder="Party dhundo — naam ya mobile" value="${esc(L.q)}" aria-label="Party dhundo">
          <div class="max-h-[60vh] overflow-y-auto space-y-1 pr-1">
            ${list.length ? list.map((x) => `<button data-lp="${esc(x.id)}" class="w-full text-left px-3 py-2 rounded-xl border ${p && String(p.id) === String(x.id) ? 'border-wa bg-emerald-50' : 'border-slate-200 hover:border-wa'} flex justify-between gap-2">
              <span class="min-w-0"><b class="block truncate">${esc(x.name)}</b><span class="text-[11px] text-slate-500">${esc(x.phone || '—')}</span></span>
              <span class="text-sm whitespace-nowrap ${num(x.udhaar_balance) > 0 ? 'text-red-700 font-bold' : 'text-emerald-700'}">${num(x.udhaar_balance) > 0 ? rs(x.udhaar_balance) : 'Clear'}</span></button>`).join('')
              : `<p class="text-sm text-slate-500 py-6 text-center">${S.parties.length ? 'Koi party nahi mili.' : 'Abhi koi party nahi — pehla bill banate hi party yahan aa jayegi.'}</p>`}
          </div>
        </aside>
        <div data-lbody>${p ? '<p class="text-slate-400 py-8 text-center">Loading…</p>' : '<p class="text-slate-500 py-10 text-center">Bayein taraf se party chuniye — uska poora khata yahan dikhega.</p>'}</div>
      </div>`;
    const qi = body.querySelector('[data-lq]');
    qi.oninput = PK.u.debounce(() => { L.q = qi.value; partyTab(body, c).then(() => { const n = body.querySelector('[data-lq]'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); }, 250);
    body.querySelectorAll('[data-lp]').forEach((b) => (b.onclick = () => { L.party = b.dataset.lp; partyTab(body, c); }));
    if (!p) return;
    const box = body.querySelector('[data-lbody]');
    let D;
    try { D = await partyRows(c, p); } catch (x) { box.innerHTML = `<p class="text-red-700 py-6">${esc(x.message || 'Khata load nahi hua')}</p>`; return; }
    const tDr = r2(D.rows.reduce((s, e) => s + e.dr, 0)), tCr = r2(D.rows.reduce((s, e) => s + e.cr, 0));
    const tone = (v) => (v > 0 ? 'text-red-700' : v < 0 ? 'text-emerald-700' : 'text-slate-700');
    const phone = String(p.phone || '').replace(/\D/g, '').slice(-10);
    box.innerHTML = `
      <div class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div><button data-lback class="lg:hidden text-sm text-wa-dark font-semibold mb-1">← Sab parties</button>
            <h2 class="font-head text-2xl font-extrabold leading-tight">${esc(p.name)}</h2>
            <p class="text-sm text-slate-500">${esc([p.phone, p.gstin, p.place].filter(Boolean).join(' · ') || '—')}</p></div>
          <div class="flex flex-wrap gap-2">
            <button data-lwa ${phone ? '' : 'disabled title="Party ka mobile number nahi hai"'} class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark disabled:opacity-50">WhatsApp</button>
            <button data-lpr class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Print / PDF</button>
            <button data-lcsv class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">CSV</button></div>
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Opening', D.opening, day(L.from)], ['Bill / udhaar (+)', tDr, `${nf(D.rows.filter((e) => e.dr).length)} entry`], ['Payment mila (−)', tCr, `${nf(D.rows.filter((e) => e.cr).length)} entry`], ['Baaki (closing)', D.closing, day(L.to)]]
            .map(([l, v, s], i) => `<div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${i === 0 || i === 3 ? tone(v) : ''}">${rs(v)}</div><div class="text-[11px] text-slate-400">${esc(s)}</div></div>`).join('')}
        </div>
        ${D.closing !== D.now && L.to < PK.u.today() ? `<p class="text-xs text-slate-500">Aaj ka baaki: <b class="${tone(D.now)}">${rs(D.now)}</b></p>` : ''}
        ${D.logMissing ? '<p class="text-xs text-amber-700">“Udhaar jodo” wali entries alag se nahi dikh rahi (database upgrade v24 baaki) — woh opening mein jud gayi hain.</p>' : ''}
        <div class="sm:hidden divide-y divide-slate-100 border-y border-slate-200">
          <div class="flex justify-between py-2 bg-slate-50 px-1"><span class="text-sm"><b>Opening</b> · ${esc(day(L.from))}</span><b class="${tone(D.opening)}">${rs(D.opening)}</b></div>
          ${D.rows.map((e) => `<div class="flex justify-between gap-3 py-2 px-1"><div class="min-w-0"><div class="text-sm font-semibold ${e.kind === 'pay' ? 'text-emerald-700' : e.kind === 'add' ? 'text-amber-700' : ''}">${esc(e.text)}</div>
              <div class="text-[11px] text-slate-500">${esc(fmt(e.at))}${e.sub ? ` · ${esc(e.sub)}` : ''}</div></div>
            <div class="text-right whitespace-nowrap"><div class="text-sm font-semibold ${e.cr ? 'text-emerald-700' : ''}">${e.dr ? `+${rs(e.dr)}` : `−${rs(e.cr)}`}</div><div class="text-[11px] ${tone(e.bal)}">bal ${rs(e.bal)}</div></div></div>`).join('')}
          ${D.rows.length ? '' : '<p class="text-sm text-slate-500 py-4 text-center">Is samay mein koi entry nahi.</p>'}
          <div class="flex justify-between py-2 px-1 font-bold"><span>Baaki (closing)</span><span class="${tone(D.closing)}">${rs(D.closing)}</span></div>
        </div>
        <div class="hidden sm:block overflow-x-auto"><table class="w-full text-sm min-w-[620px]">
          <thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">Detail</th><th class="${PK.cls.th} text-right">Bill / Udhaar (+)</th><th class="${PK.cls.th} text-right">Payment (−)</th><th class="${PK.cls.th} text-right">Balance</th></tr></thead>
          <tbody>
            <tr class="border-b border-slate-100 bg-slate-50"><td class="${PK.cls.td}">${esc(day(L.from))}</td><td class="${PK.cls.td}"><b>Opening balance</b></td><td class="${PK.cls.td}"></td><td class="${PK.cls.td}"></td><td class="${PK.cls.td} text-right font-bold ${tone(D.opening)}">${rs(D.opening)}</td></tr>
            ${D.rows.map((e) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} whitespace-nowrap">${esc(fmt(e.at))}</td>
              <td class="${PK.cls.td}"><span class="${e.kind === 'pay' ? 'text-emerald-700' : e.kind === 'add' ? 'text-amber-700' : ''} font-semibold">${esc(e.text)}</span>${e.sub ? `<div class="text-[11px] text-slate-500">${esc(e.sub)}</div>` : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${e.dr ? rs(e.dr) : ''}</td><td class="${PK.cls.td} text-right whitespace-nowrap text-emerald-700">${e.cr ? rs(e.cr) : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold ${tone(e.bal)}">${rs(e.bal)}</td></tr>`).join('')}
            ${D.rows.length ? '' : `<tr><td colspan="5" class="${PK.cls.td} text-center text-slate-500 py-6">Is samay mein koi entry nahi.</td></tr>`}
          </tbody>
          <tfoot><tr class="border-t-2 border-slate-800 font-bold"><td class="${PK.cls.td}" colspan="2">Closing balance</td><td class="${PK.cls.td} text-right">${rs(tDr)}</td><td class="${PK.cls.td} text-right">${rs(tCr)}</td><td class="${PK.cls.td} text-right ${tone(D.closing)}">${rs(D.closing)}</td></tr></tfoot>
        </table></div>
      </div>`;
    const back = box.querySelector('[data-lback]'); if (back) back.onclick = () => { L.party = null; partyTab(body, c); };
    box.querySelector('[data-lwa]').onclick = () => { if (phone) window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(statementText(c, p, D))}`, '_blank', 'noopener'); };
    box.querySelector('[data-lpr]').onclick = () => printLedger(c, p, D);
    box.querySelector('[data-lcsv]').onclick = () => downloadCsv(`khata-${p.name}-${L.from}-${L.to}.csv`,
      [['Date', 'Detail', 'Note', 'Bill/Udhaar (+)', 'Payment (-)', 'Balance'], [L.from, 'Opening balance', '', '', '', D.opening], ...D.rows.map((e) => [dKey(e.at), e.text, e.sub || '', e.dr || '', e.cr || '', e.bal])]);
  }

  function downloadCsv(name, rows) {
    const txt = rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + txt], { type: 'text/csv' })); a.download = name.replace(/[^\w.-]+/g, '-');
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ---------- profit / loss ---------- */
  async function plTab(body, c) {
    const [gte, lt] = PK.dateBounds(L.from, L.to);
    body.innerHTML = '<p class="text-slate-400 py-8 text-center">Loading…</p>';
    let rows;
    try { rows = await PK.db.all(() => PK.sb.from('bills').select('invoice_no,sale_date,party_name,item_name,item_ref,warehouse_id,qty,total_amount,gst_amount').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date'), 50000); }
    catch (x) { body.innerHTML = `<p class="text-red-700 py-6">${esc(x.message || 'Load nahi hua')}</p>`; return; }
    const items = PK.state.items || [];
    const byId = new Map(items.map((i) => [String(i.id), i]));
    const byName = new Map(); for (const i of items) { const k = `${String(i.name).trim().toLowerCase()}|${i.warehouse_id}`; if (!byName.has(k)) byName.set(k, i); const k2 = String(i.name).trim().toLowerCase(); if (!byName.has(k2)) byName.set(k2, i); }
    const find = (r) => byId.get(String(r.item_ref || '')) || byName.get(`${String(r.item_name || '').trim().toLowerCase()}|${r.warehouse_id}`) || byName.get(String(r.item_name || '').trim().toLowerCase());
    const T = { sale: 0, cost: 0, saleKnown: 0, gst: 0, unknown: 0, unknownSale: 0, bills: new Set() };
    const grp = { item: new Map(), party: new Map(), day: new Map() };
    const add = (m, k, label, sale, cost, known) => { const g = m.get(k) || m.set(k, { label, sale: 0, cost: 0, saleKnown: 0, unknownSale: 0, n: 0 }).get(k); g.sale += sale; g.n++; if (known) { g.cost += cost; g.saleKnown += sale; } else g.unknownSale += sale; };
    const missing = new Map();
    for (const r of rows) {
      const sale = r2(num(r.total_amount) - num(r.gst_amount)), it = find(r), pr = it ? num(it.purchase_rate) : 0, known = pr > 0, cost = known ? r2(num(r.qty) * pr) : 0;
      T.sale += sale; T.gst += num(r.gst_amount); T.bills.add(r.invoice_no);
      if (known) { T.cost += cost; T.saleKnown += sale; } else { T.unknown++; T.unknownSale += sale; missing.set(String(r.item_name), (missing.get(String(r.item_name)) || 0) + 1); }
      add(grp.item, String(r.item_name || '—'), r.item_name || '—', sale, cost, known);
      add(grp.party, String(r.party_name || '—').toLowerCase(), r.party_name || '—', sale, cost, known);
      add(grp.day, dKey(r.sale_date), day(r.sale_date), sale, cost, known);
    }
    const profit = r2(T.saleKnown - T.cost), pct = T.saleKnown > 0 ? Math.round((profit / T.saleKnown) * 1000) / 10 : 0;
    const tone = profit > 0 ? 'text-emerald-700' : profit < 0 ? 'text-red-700' : 'text-slate-700';
    const G = [...grp[L.pl].values()].map((g) => ({ ...g, profit: r2(g.saleKnown - g.cost) })).sort((a, b) => (L.pl === 'day' ? 0 : b.profit - a.profit));
    if (L.pl === 'day') G.reverse();
    body.innerHTML = `
      <div class="space-y-4">
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Bikri (bina GST)', rs(T.sale), `${nf(T.bills.size)} bills · GST ${rs(T.gst)}`, ''], ['Kharid (cost)', rs(T.cost), 'qty × kharid rate', ''],
             [profit >= 0 ? 'Munafa (profit)' : 'Nuksaan (loss)', rs(Math.abs(profit)), T.saleKnown ? `${pct}% margin` : '—', tone], ['Kharid rate nahi', nf(T.unknown), T.unknown ? `${rs(T.unknownSale)} ki bikri ginti se bahar` : 'Sab items mein hai 👍', T.unknown ? 'text-amber-700' : '']]
            .map(([l, v, s, cl]) => `<div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${cl}">${v}</div><div class="text-[11px] text-slate-400">${s}</div></div>`).join('')}
        </div>
        ${missing.size ? `<p class="text-xs text-amber-700 leading-snug">Inka kharid rate nahi hai, isliye munafa mein nahi gine: ${[...missing.keys()].slice(0, 12).map(esc).join(', ')}${missing.size > 12 ? ` +${nf(missing.size - 12)}` : ''}. Stock page par item → Edit → “Kharid rate” bhariye.</p>` : ''}
        <p class="text-[11px] text-slate-500">Munafa = bikri (bina GST) − (qty × aaj ka kharid rate). Kharcha (kiraya, salary, transport) isme nahi juda.</p>
        <div class="flex flex-wrap gap-2">${[['item', 'Item-wise'], ['party', 'Party-wise'], ['day', 'Day-wise']].map(([k, l]) => `<button data-pl="${k}" class="${PK.cls.btnSm} ${L.pl === k ? 'bg-wa text-white' : 'bg-slate-100 hover:bg-slate-200'}">${l}</button>`).join('')}
          <button data-plcsv class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 ml-auto">CSV</button></div>
        <div class="overflow-x-auto"><table class="w-full text-sm min-w-[560px]">
          <thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">${L.pl === 'item' ? 'Item' : L.pl === 'party' ? 'Party' : 'Din'}</th><th class="${PK.cls.th} text-right">Bikri</th><th class="${PK.cls.th} text-right">Kharid</th><th class="${PK.cls.th} text-right">Munafa</th><th class="${PK.cls.th} text-right">Margin</th></tr></thead>
          <tbody>${G.length ? G.map((g) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td}"><b>${esc(g.label)}</b>${g.unknownSale ? `<div class="text-[11px] text-amber-700">${rs(g.unknownSale)} bina kharid rate</div>` : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${rs(g.sale)}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${g.saleKnown ? rs(g.cost) : '—'}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold ${g.profit > 0 ? 'text-emerald-700' : g.profit < 0 ? 'text-red-700' : ''}">${g.saleKnown ? rs(g.profit) : '—'}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${g.saleKnown ? `${Math.round((g.profit / g.saleKnown) * 1000) / 10}%` : '—'}</td></tr>`).join('')
            : `<tr><td colspan="5" class="${PK.cls.td} text-center text-slate-500 py-6">Is samay mein koi bikri nahi.</td></tr>`}</tbody>
          ${G.length ? `<tfoot><tr class="border-t-2 border-slate-800 font-bold"><td class="${PK.cls.td}">Total</td><td class="${PK.cls.td} text-right">${rs(T.sale)}</td><td class="${PK.cls.td} text-right">${rs(T.cost)}</td><td class="${PK.cls.td} text-right ${tone}">${rs(profit)}</td><td class="${PK.cls.td} text-right">${T.saleKnown ? `${pct}%` : '—'}</td></tr></tfoot>` : ''}
        </table></div>
      </div>`;
    body.querySelectorAll('[data-pl]').forEach((b) => (b.onclick = () => { L.pl = b.dataset.pl; plTab(body, c); }));
    body.querySelector('[data-plcsv]').onclick = () => downloadCsv(`profit-${L.pl}-${L.from}-${L.to}.csv`,
      [[L.pl === 'item' ? 'Item' : L.pl === 'party' ? 'Party' : 'Date', 'Sale (no GST)', 'Cost', 'Profit', 'Sale without purchase rate'], ...G.map((g) => [g.label, r2(g.sale), r2(g.cost), g.profit, r2(g.unknownSale)])]);
  }

  /* ---------- page ---------- */
  PK.register('ledger', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">Pehle ek client select kariye.</div>`; return; }
      if (!L.from) { L.to = PK.u.today(); L.from = fyStart(); }
      if (L.tab === 'pl' && !canPL()) L.tab = 'party';
      const TABS = [['party', 'Party ledger'], ...(canPL() ? [['pl', 'Profit / Loss']] : [])];
      root.innerHTML = `
        <div class="space-y-4">
          <div><h1 class="font-head text-3xl font-extrabold leading-none">Ledger</h1><p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · har party ka alag khata${canPL() ? ' · munafa / nuksaan' : ''}</p></div>
          <form data-lf class="${PK.cls.card} p-3 sm:p-4 flex flex-wrap gap-3 items-end">
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">From</span><input type="date" name="from" class="${PK.cls.input}" value="${esc(L.from)}"></label>
            <label><span class="block text-xs font-semibold text-slate-500 mb-1">To</span><input type="date" name="to" class="${PK.cls.input}" value="${esc(L.to)}"></label>
            <div class="flex gap-2 flex-wrap">${[['Aaj', 0], ['30 din', 29], ['Is FY', 'fy'], ['Sab', 'all']].map(([l, d]) => `<button type="button" data-lr="${d}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">${l}</button>`).join('')}</div>
          </form>
          <section class="${PK.cls.card}">
            <div class="flex overflow-x-auto border-b border-slate-200" role="tablist">
              ${TABS.map(([k, l]) => `<button role="tab" data-lt="${k}" aria-selected="${L.tab === k}" class="flex-none px-4 min-h-[50px] font-head font-bold border-b-4 whitespace-nowrap ${L.tab === k ? 'border-wa text-wa-dark' : 'border-transparent text-slate-500 hover:text-ink'}">${l}</button>`).join('')}
            </div>
            <div data-lb class="p-3 sm:p-5"></div>
          </section>
        </div>`;
      const f = root.querySelector('[data-lf]');
      const apply = () => { L.from = f.elements.from.value || L.from; L.to = f.elements.to.value || L.to; if (L.from > L.to) [L.from, L.to] = [L.to, L.from]; PK.show('ledger'); };
      f.elements.from.onchange = apply; f.elements.to.onchange = apply;
      f.querySelectorAll('[data-lr]').forEach((b) => (b.onclick = () => {
        const d = b.dataset.lr; L.to = PK.u.today();
        L.from = d === 'fy' ? fyStart() : d === 'all' ? '2000-01-01' : PK.u.addDays(L.to, -Number(d)); PK.show('ledger');
      }));
      root.querySelectorAll('[data-lt]').forEach((b) => (b.onclick = () => { L.tab = b.dataset.lt; PK.show('ledger'); }));
      const body = root.querySelector('[data-lb]');
      if (L.tab === 'pl') await plTab(body, c); else await partyTab(body, c);
    },
  });
  /** open one party's khata from anywhere (Parties page button) */
  PK.openLedger = (partyId) => { L.tab = 'party'; L.party = partyId; PK.show('ledger'); };
})(window.PK);
