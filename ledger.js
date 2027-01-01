/* =====================================================================
   Pree Khata — ledger.js (build 40)
   Ledger page, three tabs (v57: + Purchase / Supplier — register and supplier khata; Kharid vs Bikri in P/L):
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
  const L = { tab: 'party', party: null, from: null, to: null, q: '', pl: 'item', sup: 'all', sq: '', supOpen: false };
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
      PK.db.all(() => PK.sb.from('bills').select('invoice_no,sale_date,total_amount,gst_amount,item_name,qty,rate,party_name,payment_status,paid_amount,whatsapp_message').eq('client_id', c.id).ilike('party_name', like(p.name)).gte('sale_date', gte).order('sale_date'), 20000),
      PK.db.all(() => PK.sb.from('payments').select('id,invoice_no,amount,mode,note,created_at').eq('client_id', c.id).ilike('party_name', like(p.name)).gte('created_at', a).order('created_at'), 20000),
      PK.sb.from('pk_udhaar_log').select('id,amount,note,created_at').eq('client_id', c.id).ilike('party_name', like(p.name)).gte('created_at', a).order('created_at').limit(5000),
    ]);
    const inv = new Map();
    for (const b of bills) {
      const k = b.invoice_no || `${b.sale_date}`;
      const g = inv.get(k) || inv.set(k, { at: when(b.sale_date), invoice_no: b.invoice_no, total: 0, items: [], status: b.payment_status || (PK.u.isCash && PK.u.isCash(b.whatsapp_message) ? 'paid' : 'udhaar'), paidAmt: 0 }).get(k);
      g.paidAmt = Math.max(g.paidAmt, num(b.paid_amount));
      g.total += num(b.total_amount); g.items.push(`${nf(b.qty)} ${b.item_name} @ ${rs(b.rate)}`);   // v57: sale rate shown
    }
    const out = [];
    const paidOn = new Map();
    for (const y of pays) if (y.invoice_no) paidOn.set(y.invoice_no, r2((paidOn.get(y.invoice_no) || 0) + num(y.amount)));
    for (const g of inv.values()) {
      out.push({ at: g.at, ord: 0, kind: 'bill', inv: g.invoice_no, text: `Bill ${g.invoice_no || ''}`, sub: g.items.join(', '), dr: r2(g.total), cr: 0 });
      /* v58: money taken with the bill ("Poora mila") that has no payment entry → show it, so the balance stays right */
      const paid = g.status === 'paid' && !(g.paidAmt > 0) ? r2(g.total) : g.paidAmt;
      const miss = r2(paid - (paidOn.get(g.invoice_no) || 0));
      if (g.status !== 'pending' && miss > 0.01) out.push({ at: g.at, ord: 1, kind: 'pay', inv: g.invoice_no, text: 'Payment mila · bill ke saath', sub: g.invoice_no ? `bill ${g.invoice_no}` : '', dr: 0, cr: miss });
    }
    for (const y of pays) out.push({ at: y.created_at, ord: 1, kind: 'pay', inv: y.invoice_no, text: `Payment mila · ${String(y.mode || 'cash').toUpperCase()}`, sub: [y.invoice_no ? `bill ${y.invoice_no}` : '', y.note || ''].filter(Boolean).join(' · '), dr: 0, cr: r2(num(y.amount)) });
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

  /* v59: a bill in the ledger opens the full bill */
  const linv = (e) => (e.inv ? `<button type="button" data-linv="${esc(e.inv)}" class="text-left underline decoration-dotted underline-offset-2 hover:text-wa-dark">${esc(e.text)}</button>` : esc(e.text));
  function bindInv(box, c) { box.querySelectorAll('[data-linv]').forEach((b) => (b.onclick = () => PK.showBill && PK.showBill({ client_id: c.id, invoice_no: b.dataset.linv }))); }
  PK.ledgerBindInv = bindInv;

  function statementText(c, p, D) {
    const lines = D.rows.map((e) => `${fmt(e.at)} · ${e.text}${e.sub && e.kind === 'bill' ? ` (${e.sub})` : ''}${e.dr ? ` · +${rs(e.dr)}` : ''}${e.cr ? ` · −${rs(e.cr)}` : ''} · bal ${rs(e.bal)}`);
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
    const phone = String(p.phone || '').replace(/\D/g, '').slice(-10);   // empty → WhatsApp asks which chat
    box.innerHTML = `
      <div class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div><button data-lback class="lg:hidden text-sm text-wa-dark font-semibold mb-1">← Sab parties</button>
            <h2 class="font-head text-2xl font-extrabold leading-tight">${esc(p.name)}</h2>
            <p class="text-sm text-slate-500">${esc([p.phone, p.gstin, p.place].filter(Boolean).join(' · ') || '—')}</p></div>
          <div class="flex flex-wrap gap-2">${PK.share.buttons('pled', { print: true, csv: true })}</div>
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Opening', D.opening, day(L.from)], ['Bill / udhaar (+)', tDr, `${nf(D.rows.filter((e) => e.dr).length)} entry`], ['Payment mila (−)', tCr, `${nf(D.rows.filter((e) => e.cr).length)} entry`], ['Baaki (closing)', D.closing, day(L.to)]]
            .map(([l, v, s], i) => `<div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${i === 0 || i === 3 ? tone(v) : ''}">${rs(v)}</div><div class="text-[11px] text-slate-400">${esc(s)}</div></div>`).join('')}
        </div>
        ${D.closing !== D.now && L.to < PK.u.today() ? `<p class="text-xs text-slate-500">Aaj ka baaki: <b class="${tone(D.now)}">${rs(D.now)}</b></p>` : ''}
        ${D.logMissing ? '<p class="text-xs text-amber-700">“Udhaar jodo” wali entries alag se nahi dikh rahi (database upgrade v24 baaki) — woh opening mein jud gayi hain.</p>' : ''}
        <div class="sm:hidden divide-y divide-slate-100 border-y border-slate-200">
          <div class="flex justify-between py-2 bg-slate-50 px-1"><span class="text-sm"><b>Opening</b> · ${esc(day(L.from))}</span><b class="${tone(D.opening)}">${rs(D.opening)}</b></div>
          ${D.rows.map((e) => `<div class="flex justify-between gap-3 py-2 px-1"><div class="min-w-0"><div class="text-sm font-semibold ${e.kind === 'pay' ? 'text-emerald-700' : e.kind === 'add' ? 'text-amber-700' : ''}">${linv(e)}</div>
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
              <td class="${PK.cls.td}"><span class="${e.kind === 'pay' ? 'text-emerald-700' : e.kind === 'add' ? 'text-amber-700' : ''} font-semibold">${linv(e)}</span>${e.sub ? `<div class="text-[11px] text-slate-500">${esc(e.sub)}</div>` : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${e.dr ? rs(e.dr) : ''}</td><td class="${PK.cls.td} text-right whitespace-nowrap text-emerald-700">${e.cr ? rs(e.cr) : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold ${tone(e.bal)}">${rs(e.bal)}</td></tr>`).join('')}
            ${D.rows.length ? '' : `<tr><td colspan="5" class="${PK.cls.td} text-center text-slate-500 py-6">Is samay mein koi entry nahi.</td></tr>`}
          </tbody>
          <tfoot><tr class="border-t-2 border-slate-800 font-bold"><td class="${PK.cls.td}" colspan="2">Closing balance</td><td class="${PK.cls.td} text-right">${rs(tDr)}</td><td class="${PK.cls.td} text-right">${rs(tCr)}</td><td class="${PK.cls.td} text-right ${tone(D.closing)}">${rs(D.closing)}</td></tr></tfoot>
        </table></div>
      </div>`;
    const back = box.querySelector('[data-lback]'); if (back) back.onclick = () => { L.party = null; partyTab(body, c); };
    bindInv(box, c);
    PK.share.bind(box, 'pled', {
      phone, text: () => statementText(c, p, D), print: () => printLedger(c, p, D),
      pdf: () => ({ title: `Party ledger: ${p.name}`, fileName: `khata-${p.name}-${L.from}-${L.to}`, subtitle: `${day(L.from)} – ${day(L.to)}${p.phone ? ` · ${p.phone}` : ''}`,
        head: ['Date', 'Detail', 'Bill / Udhaar (+)', 'Payment (−)', 'Balance'], right: [2, 3, 4],
        body: [[day(L.from), 'Opening balance', '', '', rs(D.opening)], ...D.rows.map((e) => [fmt(e.at), `${e.text}${e.sub ? `\n${e.sub}` : ''}`, e.dr ? rs(e.dr) : '', e.cr ? rs(e.cr) : '', rs(e.bal)])],
        foot: ['', 'Closing balance', rs(tDr), rs(tCr), rs(D.closing)], bold: [0] }),
      csv: () => downloadCsv(`khata-${p.name}-${L.from}-${L.to}.csv`,
        [['Date', 'Detail', 'Note', 'Bill/Udhaar (+)', 'Payment (-)', 'Balance'], [L.from, 'Opening balance', '', '', '', D.opening], ...D.rows.map((e) => [dKey(e.at), e.text, e.sub || '', e.dr || '', e.cr || '', e.bal])]),
    });
  }

  function downloadCsv(name, rows) {
    const txt = rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + txt], { type: 'text/csv' })); a.download = name.replace(/[^\w.-]+/g, '-');
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ---------- v57: purchase register + supplier ledger (khata of what the shop owes) ---------- */
  const mon = (v, cur) => (PK.money ? PK.money(v, cur || 'INR') : rs(v));
  const lineTxt = (l, cur) => `${nf(l.qty)}${l.unit ? ' ' + l.unit : ''} ${l.item_name} @ ${mon(l.rate, cur)}`;
  const purMissing = (e) => /does not exist|schema cache|relation/i.test((e && e.message) || '');
  async function purchasesOf(c, { supplierId = null, upto = true } = {}) {
    let q = PK.sb.from('purchases').select('*, purchase_lines(*)').eq('client_id', c.id).gte('purchase_date', L.from);
    if (upto) q = q.lte('purchase_date', L.to);
    if (supplierId) q = q.eq('supplier_id', supplierId);
    const { data, error } = await q.order('purchase_date').order('id').limit(5000);
    if (error) throw new Error(purMissing(error) ? 'Purchase ka database update abhi baaki hai.' : error.message);
    return (data || []).map((p) => ({ ...p, purchase_lines: (p.purchase_lines || []).sort((a, b) => Number(a.id) - Number(b.id)) }));
  }
  async function supTab(body, c) {
    const S = PK.state;
    if (PK.purchase && PK.purchase.loadSuppliers) { try { await PK.purchase.loadSuppliers(); } catch (e) { /* offline */ } }
    const q = L.sq.trim().toLowerCase();
    const sups = (S.suppliers || []).filter((x) => !q || `${x.name} ${x.phone || ''}`.toLowerCase().includes(q))
      .sort((a, b) => num(b.due_inr) - num(a.due_inr) || String(a.name).localeCompare(String(b.name)));
    const sel = L.sup || 'all', sup = sel !== 'all' ? (S.suppliers || []).find((x) => String(x.id) === String(sel)) : null;
    body.innerHTML = `
      <div class="grid lg:grid-cols-[300px_1fr] gap-4">
        <aside class="space-y-2 ${L.supOpen ? 'hidden lg:block' : ''}">
          <button data-ls="all" class="w-full text-left px-3 py-2.5 rounded-xl border ${sel === 'all' ? 'border-wa bg-emerald-50' : 'border-slate-200 hover:border-wa'} font-semibold">📋 Sab purchase bills (register)</button>
          <input data-lsq class="${PK.cls.input}" placeholder="Supplier dhundo" value="${esc(L.sq)}" aria-label="Supplier dhundo">
          <div class="max-h-[55vh] overflow-y-auto space-y-1 pr-1">
            ${sups.length ? sups.map((x) => `<button data-ls="${esc(x.id)}" class="w-full text-left px-3 py-2 rounded-xl border ${String(sel) === String(x.id) ? 'border-wa bg-emerald-50' : 'border-slate-200 hover:border-wa'} flex justify-between gap-2">
              <span class="min-w-0"><b class="block truncate">${esc(x.name)}</b><span class="text-[11px] text-slate-500">${esc(x.phone || '—')}</span></span>
              <span class="text-sm whitespace-nowrap ${num(x.due_inr) > 0 ? 'text-red-700 font-bold' : 'text-emerald-700'}">${num(x.due_inr) > 0 ? rs(x.due_inr) : 'Clear'}</span></button>`).join('')
              : `<p class="text-sm text-slate-500 py-6 text-center">${(S.suppliers || []).length ? 'Koi supplier nahi mila.' : 'Abhi koi supplier nahi — pehla purchase bill save karte hi yahan aa jayega.'}</p>`}
          </div>
        </aside>
        <div data-sbody><p class="text-slate-400 py-8 text-center">Loading…</p></div>
      </div>`;
    const qi = body.querySelector('[data-lsq]');
    qi.oninput = PK.u.debounce(() => { L.sq = qi.value; supTab(body, c).then(() => { const n = body.querySelector('[data-lsq]'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); }, 250);
    body.querySelectorAll('[data-ls]').forEach((b) => (b.onclick = () => { L.sup = b.dataset.ls; L.supOpen = true; supTab(body, c); }));
    const box = body.querySelector('[data-sbody]');
    const backBtn = '<button data-sback class="lg:hidden text-sm text-wa-dark font-semibold mb-1">← Suppliers</button>';
    try { if (sup) await supLedger(box, c, sup, backBtn); else await purRegister(box, c, backBtn); }
    catch (x) { box.innerHTML = `<p class="text-red-700 py-6">${esc(x.message || 'Load nahi hua')}</p>`; }
    const bk = box.querySelector('[data-sback]'); if (bk) bk.onclick = () => { L.supOpen = false; supTab(body, c); };
  }
  async function purRegister(box, c, backBtn) {
    const P = await purchasesOf(c);
    const T = { total: 0, paid: 0, due: 0, gst: 0 };
    for (const p of P) { const fx = num(p.fx_rate) || 1; T.total += num(p.total_inr); T.paid += r2(num(p.paid) * fx); T.due += r2((num(p.total) - num(p.paid)) * fx); T.gst += r2(num(p.gst_amount) * fx); }
    const st = (p) => (p.payment_status === 'paid' ? ['green', 'Paid'] : p.payment_status === 'partial' ? ['blue', 'Partial'] : ['red', 'Baaki']);
    box.innerHTML = `
      <div class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>${backBtn}<h2 class="font-head text-2xl font-extrabold leading-tight">Purchase register</h2><p class="text-sm text-slate-500">${esc(day(L.from))} – ${esc(day(L.to))} · har purchase, supplier ke naam ke saath</p></div>
          <div class="flex flex-wrap gap-2">${PK.share.buttons('preg', { csv: true })}</div>
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Kul kharid', rs(T.total), `${nf(P.length)} bill${T.gst ? ` · GST ${rs(T.gst)}` : ''}`], ['Diya', rs(T.paid), 'supplier ko'], ['Baaki dena', rs(T.due), 'in bills ka'], ['Suppliers', nf(new Set(P.map((p) => p.supplier_name)).size), 'is samay']]
            .map(([l, v, s2], i) => `<div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${i === 2 && T.due > 0 ? 'text-red-700' : ''}">${v}</div><div class="text-[11px] text-slate-400">${esc(s2)}</div></div>`).join('')}
        </div>
        <div class="sm:hidden divide-y divide-slate-100 border-y border-slate-200">
          ${P.length ? P.slice().reverse().map((p) => { const [tn, lb] = st(p); return `<div class="py-2 px-1 space-y-0.5"><div class="flex justify-between gap-2"><b class="text-sm">${esc(p.supplier_name)}</b><b class="text-sm whitespace-nowrap">${mon(p.total, p.currency)}</b></div>
              <div class="text-[11px] text-slate-500">${esc(day(p.purchase_date))} · ${esc(p.ref_no)}${p.supplier_bill_no ? ` · bill ${esc(p.supplier_bill_no)}` : ''}</div>
              <div class="text-xs text-slate-600">${p.purchase_lines.map((l) => esc(lineTxt(l, p.currency))).join('<br>')}</div>
              <div class="flex justify-between items-center">${PK.badge(tn, lb)}${num(p.total) - num(p.paid) > 0.004 ? `<span class="text-xs text-red-700 font-semibold">baaki ${mon(r2(num(p.total) - num(p.paid)), p.currency)}</span>` : ''}<button data-pv="${p.id}" class="text-xs font-semibold text-wa-dark">Bill dekho</button></div></div>`; }).join('')
            : '<p class="text-sm text-slate-500 py-4 text-center">Is samay mein koi purchase nahi.</p>'}
        </div>
        <div class="hidden sm:block overflow-x-auto"><table class="w-full text-sm min-w-[720px]">
          <thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">No.</th><th class="${PK.cls.th}">Supplier</th><th class="${PK.cls.th}">Items (qty × rate)</th><th class="${PK.cls.th} text-right">Total</th><th class="${PK.cls.th} text-right">Diya</th><th class="${PK.cls.th} text-right">Baaki</th><th></th></tr></thead>
          <tbody>${P.length ? P.map((p) => `<tr class="border-b border-slate-100 align-top"><td class="${PK.cls.td} whitespace-nowrap">${esc(day(p.purchase_date))}</td>
              <td class="${PK.cls.td} whitespace-nowrap font-mono text-xs">${esc(p.ref_no)}${p.supplier_bill_no ? `<div class="text-[11px] text-slate-500">bill ${esc(p.supplier_bill_no)}</div>` : ''}</td>
              <td class="${PK.cls.td} font-semibold">${esc(p.supplier_name)}</td><td class="${PK.cls.td} text-xs text-slate-600">${p.purchase_lines.map((l) => esc(lineTxt(l, p.currency))).join('<br>')}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold">${mon(p.total, p.currency)}</td><td class="${PK.cls.td} text-right whitespace-nowrap text-emerald-700">${num(p.paid) > 0 ? mon(p.paid, p.currency) : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap ${num(p.total) - num(p.paid) > 0.004 ? 'text-red-700 font-semibold' : 'text-slate-400'}">${mon(r2(num(p.total) - num(p.paid)), p.currency)}</td>
              <td class="${PK.cls.td}"><button data-pv="${p.id}" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark">Bill</button></td></tr>`).join('')
            : `<tr><td colspan="8" class="${PK.cls.td} text-center text-slate-500 py-6">Is samay mein koi purchase nahi.</td></tr>`}</tbody>
          ${P.length ? `<tfoot><tr class="border-t-2 border-slate-800 font-bold"><td class="${PK.cls.td}" colspan="4">Total</td><td class="${PK.cls.td} text-right">${rs(T.total)}</td><td class="${PK.cls.td} text-right">${rs(T.paid)}</td><td class="${PK.cls.td} text-right">${rs(T.due)}</td><td></td></tr></tfoot>` : ''}
        </table></div>
      </div>`;
    box.querySelectorAll('[data-pv]').forEach((b) => (b.onclick = () => PK.purchase && (PK.purchase.view || PK.purchase.print)(b.dataset.pv)));
    const text = () => `*${c.business_name || ''}*\nPurchase register · ${day(L.from)} – ${day(L.to)}\n\n${P.map((p) => `${day(p.purchase_date)} · ${p.ref_no} · ${p.supplier_name} · ${mon(p.total, p.currency)}${num(p.total) - num(p.paid) > 0.004 ? ` (baaki ${mon(r2(num(p.total) - num(p.paid)), p.currency)})` : ''}\n   ${p.purchase_lines.map((l) => lineTxt(l, p.currency)).join(', ')}`).join('\n')}\n\n*Kul kharid: ${rs(T.total)}* · Diya ${rs(T.paid)} · Baaki ${rs(T.due)}`;
    PK.share.bind(box, 'preg', {
      text,
      pdf: () => ({ title: 'Purchase register', fileName: `purchase-register-${L.from}-${L.to}`, subtitle: `${day(L.from)} – ${day(L.to)} · ${nf(P.length)} bills`,
        head: ['Date', 'No.', 'Supplier', 'Items (qty × rate)', 'Total', 'Diya', 'Baaki'], right: [4, 5, 6],
        body: P.map((p) => [day(p.purchase_date), `${p.ref_no}${p.supplier_bill_no ? `\nbill ${p.supplier_bill_no}` : ''}`, p.supplier_name, p.purchase_lines.map((l) => lineTxt(l, p.currency)).join('\n'), mon(p.total, p.currency), num(p.paid) > 0 ? mon(p.paid, p.currency) : '', mon(r2(num(p.total) - num(p.paid)), p.currency)]),
        foot: ['', '', '', 'Total', rs(T.total), rs(T.paid), rs(T.due)] }),
      csv: () => downloadCsv(`purchase-register-${L.from}-${L.to}.csv`, [['Date', 'No', 'Supplier bill', 'Supplier', 'Item', 'Qty', 'Unit', 'Rate', 'GST', 'Line total', 'Bill total', 'Paid', 'Due'],
        ...P.flatMap((p) => p.purchase_lines.map((l, i) => [p.purchase_date, p.ref_no, p.supplier_bill_no || '', p.supplier_name, l.item_name, l.qty, l.unit || '', l.rate, l.gst_amount, l.total, i ? '' : p.total, i ? '' : p.paid, i ? '' : r2(num(p.total) - num(p.paid))]))]),
    });
  }
  async function supLedger(box, c, sup, backBtn) {
    const a = new Date(`${L.from}T00:00:00`).toISOString();
    const [P, pays] = await Promise.all([
      purchasesOf(c, { supplierId: sup.id, upto: false }),
      PK.sb.from('supplier_payments').select('*').eq('client_id', c.id).eq('supplier_id', sup.id).gte('created_at', a).order('created_at').limit(5000),
    ]);
    if (pays.error) throw new Error(pays.error.message);
    const ev = [];
    for (const p of P.filter((x) => x.currency === 'INR')) ev.push({ at: when(p.purchase_date), ord: 0, kind: 'pur', id: p.id, text: `Purchase ${p.ref_no}${p.supplier_bill_no ? ` · bill ${p.supplier_bill_no}` : ''}`, sub: p.purchase_lines.map((l) => lineTxt(l, 'INR')).join(', '), cr: r2(num(p.total)), dr: 0 });
    for (const y of (pays.data || []).filter((x) => x.currency === 'INR')) ev.push({ at: y.created_at, ord: 1, kind: 'pay', text: `Supplier ko diya · ${String(y.mode || 'cash').toUpperCase()}`, sub: [y.purchase_id ? `purchase ${(P.find((p) => String(p.id) === String(y.purchase_id)) || {}).ref_no || ''}` : '', y.note || ''].filter(Boolean).join(' · '), cr: 0, dr: r2(num(y.amount)) });
    ev.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.ord - y.ord));
    const opening = r2(num(sup.due_inr) - ev.reduce((t, e) => t + e.cr - e.dr, 0));
    let bal = opening; const rows = [];
    for (const e of ev) { bal = r2(bal + e.cr - e.dr); if (dKey(e.at) <= L.to) rows.push({ ...e, bal }); }
    const closing = rows.length ? rows[rows.length - 1].bal : opening;
    const tCr = r2(rows.reduce((t, e) => t + e.cr, 0)), tDr = r2(rows.reduce((t, e) => t + e.dr, 0));
    const tone = (v) => (v > 0 ? 'text-red-700' : v < 0 ? 'text-emerald-700' : 'text-slate-700');
    box.innerHTML = `
      <div class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>${backBtn}<h2 class="font-head text-2xl font-extrabold leading-tight">${esc(sup.name)}</h2><p class="text-sm text-slate-500">${esc([sup.phone, sup.gstin, sup.country].filter(Boolean).join(' · ') || 'Supplier')} · supplier khata</p></div>
          <div class="flex flex-wrap gap-2">${PK.share.buttons('sled', { csv: true })}</div>
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Opening (dena)', opening, day(L.from)], ['Kharid (+)', tCr, `${nf(rows.filter((e) => e.cr).length)} purchase`], ['Diya (−)', tDr, `${nf(rows.filter((e) => e.dr).length)} payment`], ['Dena baaki', closing, day(L.to)]]
            .map(([l, v, s2], i) => `<div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${i === 0 || i === 3 ? tone(v) : ''}">${rs(v)}</div><div class="text-[11px] text-slate-400">${esc(s2)}</div></div>`).join('')}
        </div>
        <div class="divide-y divide-slate-100 border-y border-slate-200">
          <div class="flex justify-between py-2 bg-slate-50 px-1"><span class="text-sm"><b>Opening</b> · ${esc(day(L.from))}</span><b class="${tone(opening)}">${rs(opening)}</b></div>
          ${rows.map((e) => `<div class="flex justify-between gap-3 py-2 px-1"><div class="min-w-0"><div class="text-sm font-semibold ${e.kind === 'pay' ? 'text-emerald-700' : ''}">${esc(e.text)}${e.kind === 'pur' ? ` <button data-pv="${e.id}" class="text-xs font-semibold text-wa-dark ml-1">Bill</button>` : ''}</div>
              <div class="text-[11px] text-slate-500">${esc(fmt(e.at))}${e.sub ? ` · ${esc(e.sub)}` : ''}</div></div>
            <div class="text-right whitespace-nowrap"><div class="text-sm font-semibold ${e.dr ? 'text-emerald-700' : ''}">${e.cr ? `+${rs(e.cr)}` : `−${rs(e.dr)}`}</div><div class="text-[11px] ${tone(e.bal)}">baaki ${rs(e.bal)}</div></div></div>`).join('')}
          ${rows.length ? '' : '<p class="text-sm text-slate-500 py-4 text-center">Is samay mein koi entry nahi.</p>'}
          <div class="flex justify-between py-2 px-1 font-bold"><span>Dena baaki (closing)</span><span class="${tone(closing)}">${rs(closing)}</span></div>
        </div>
        ${P.some((x) => x.currency !== 'INR') ? '<p class="text-xs text-slate-500">Purane ¥ bills is khata mein nahi gine (unka hisaab Purchase tab mein hai).</p>' : ''}
      </div>`;
    box.querySelectorAll('[data-pv]').forEach((b) => (b.onclick = () => PK.purchase && (PK.purchase.view || PK.purchase.print)(b.dataset.pv)));
    const text = () => `*${c.business_name || ''}*\nSupplier khata: ${sup.name}\n${day(L.from)} se ${day(L.to)}\n\nOpening: ${rs(opening)}\n${rows.map((e) => `${fmt(e.at)} · ${e.text}${e.kind === 'pur' && e.sub ? ` (${e.sub})` : ''} · ${e.cr ? `+${rs(e.cr)}` : `−${rs(e.dr)}`} · baaki ${rs(e.bal)}`).join('\n')}\n\n*Dena baaki: ${rs(closing)}*`;
    PK.share.bind(box, 'sled', {
      phone: sup.phone, text,
      pdf: () => ({ title: `Supplier khata: ${sup.name}`, fileName: `supplier-${sup.name}-${L.from}-${L.to}`, subtitle: `${day(L.from)} – ${day(L.to)}${sup.phone ? ` · ${sup.phone}` : ''}`,
        head: ['Date', 'Detail', 'Kharid (+)', 'Diya (−)', 'Dena baaki'], right: [2, 3, 4],
        body: [[day(L.from), 'Opening balance', '', '', rs(opening)], ...rows.map((e) => [fmt(e.at), `${e.text}${e.sub ? `\n${e.sub}` : ''}`, e.cr ? rs(e.cr) : '', e.dr ? rs(e.dr) : '', rs(e.bal)])],
        foot: ['', 'Closing balance', rs(tCr), rs(tDr), rs(closing)], bold: [0] }),
      csv: () => downloadCsv(`supplier-${sup.name}-${L.from}-${L.to}.csv`, [['Date', 'Detail', 'Note', 'Purchase (+)', 'Paid (-)', 'Due'], [L.from, 'Opening balance', '', '', '', opening], ...rows.map((e) => [dKey(e.at), e.text, e.sub || '', e.cr || '', e.dr || '', e.bal])]),
    });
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
    const add = (m, k, label, sale, cost, known, r, pr) => {
      const g = m.get(k) || m.set(k, { label, sale: 0, cost: 0, saleKnown: 0, unknownSale: 0, n: 0, q: 0, its: new Map() }).get(k);
      g.sale += sale; g.n++; g.q += num(r.qty); if (known) { g.cost += cost; g.saleKnown += sale; } else g.unknownSale += sale;
      const ik = String(r.item_name || '—'), x = g.its.get(ik) || g.its.set(ik, { name: ik, q: 0, sale: 0, pr: 0 }).get(ik);   // v61: rates per item
      x.q += num(r.qty); x.sale += sale; x.pr = pr;
    };
    const missing = new Map();
    for (const r of rows) {
      const sale = r2(num(r.total_amount) - num(r.gst_amount)), it = find(r), pr = it ? num(it.purchase_rate) : 0, known = pr > 0, cost = known ? r2(num(r.qty) * pr) : 0;
      T.sale += sale; T.gst += num(r.gst_amount); T.bills.add(r.invoice_no);
      if (known) { T.cost += cost; T.saleKnown += sale; } else { T.unknown++; T.unknownSale += sale; missing.set(String(r.item_name), (missing.get(String(r.item_name)) || 0) + 1); }
      add(grp.item, String(r.item_name || '—'), r.item_name || '—', sale, cost, known, r, pr);
      add(grp.party, String(r.party_name || '—').toLowerCase(), r.party_name || '—', sale, cost, known, r, pr);
      add(grp.day, dKey(r.sale_date), day(r.sale_date), sale, cost, known, r, pr);
    }
    const profit = r2(T.saleKnown - T.cost), pct = T.saleKnown > 0 ? Math.round((profit / T.saleKnown) * 1000) / 10 : 0;
    const tone = profit > 0 ? 'text-emerald-700' : profit < 0 ? 'text-red-700' : 'text-slate-700';
    /* v57: purchases of the same period — kharid vs bikri per item, and per supplier */
    let purs = null;
    try { purs = await purchasesOf(c); } catch (e) { purs = null; }
    const K = { buy: 0, gst: 0, total: 0, due: 0, n: purs ? purs.length : 0 };
    const kb = new Map(), ks = new Map();
    const nk = (n) => String(n || '').trim().toLowerCase();
    for (const p of purs || []) {
      const fx = num(p.fx_rate) || 1;
      K.total += num(p.total_inr); K.gst += r2(num(p.gst_amount) * fx); K.due += r2((num(p.total) - num(p.paid)) * fx);
      const sg = ks.get(p.supplier_name) || ks.set(p.supplier_name, { label: p.supplier_name, n: 0, buy: 0, gst: 0, total: 0, paid: 0, due: 0 }).get(p.supplier_name);
      sg.n++; sg.gst += r2(num(p.gst_amount) * fx); sg.total += num(p.total_inr); sg.paid += r2(num(p.paid) * fx); sg.due += r2((num(p.total) - num(p.paid)) * fx);
      for (const l of p.purchase_lines) {
        const amt = r2(num(l.qty) * num(l.cost_inr || num(l.rate) * fx)); K.buy += amt; sg.buy += amt;
        const g = kb.get(nk(l.item_name)) || kb.set(nk(l.item_name), { label: l.item_name, bq: 0, ba: 0, sq: 0, sa: 0, sup: new Set() }).get(nk(l.item_name));
        g.bq += num(l.qty); g.ba += amt; g.sup.add(p.supplier_name);
      }
    }
    for (const r of rows) {
      const g = kb.get(nk(r.item_name)) || kb.set(nk(r.item_name), { label: r.item_name || '—', bq: 0, ba: 0, sq: 0, sa: 0, sup: new Set() }).get(nk(r.item_name));
      g.sq += num(r.qty); g.sa += r2(num(r.total_amount) - num(r.gst_amount));
    }
    const KV = [...kb.values()].map((g) => {
      const it = (PK.state.items || []).find((i) => nk(i.name) === nk(g.label));
      const avgB = g.bq > 0 ? g.ba / g.bq : it ? num(it.purchase_rate) : 0, avgS = g.sq > 0 ? g.sa / g.sq : 0;
      return { ...g, avgB, avgS, profit: avgB > 0 && g.sq > 0 ? r2(g.sa - g.sq * avgB) : null };
    }).sort((a, b) => (b.profit ?? -1e15) - (a.profit ?? -1e15) || b.ba - a.ba);
    const SV = [...ks.values()].sort((a, b) => b.total - a.total);
    const stockVal = r2((PK.state.items || []).reduce((t, i) => t + Math.max(0, num(i.stock)) * num(i.purchase_rate), 0));
    const G = [...(grp[L.pl] || grp.item).values()].map((g) => ({ ...g, profit: r2(g.saleKnown - g.cost) })).sort((a, b) => (L.pl === 'day' ? 0 : b.profit - a.profit));
    if (L.pl === 'day') G.reverse();
    const th = (t, r) => `<th class="${PK.cls.th} ${r ? 'text-right' : ''}">${t}</th>`, td = (t, cls = '') => `<td class="${PK.cls.td} ${cls}">${t}</td>`;
    const pc = (v) => (v > 0 ? 'text-emerald-700' : v < 0 ? 'text-red-700' : '');
    let V;   // { head, rows, foot, pdf: { head, body, foot, right } }
    if (L.pl === 'kharid') {
      V = { head: [th('Item'), th('Kharid (qty · ₹)', 1), th('Bikri (qty · ₹)', 1), th('Avg kharid', 1), th('Avg bikri', 1), th('Munafa', 1)].join(''),
        rows: KV.map((g) => `<tr class="border-b border-slate-100">${td(`<b>${esc(g.label)}</b>${g.sup.size ? `<div class="text-[11px] text-slate-500">${esc([...g.sup].join(', '))}</div>` : ''}`)}
          ${td(g.bq ? `${nf(g.bq)} · ${rs(g.ba)}` : '—', 'text-right whitespace-nowrap')}${td(g.sq ? `${nf(g.sq)} · ${rs(g.sa)}` : '—', 'text-right whitespace-nowrap')}
          ${td(g.avgB ? rs(g.avgB) : '—', 'text-right whitespace-nowrap')}${td(g.avgS ? rs(g.avgS) : '—', 'text-right whitespace-nowrap')}${td(g.profit === null ? '—' : rs(g.profit), `text-right whitespace-nowrap font-semibold ${pc(g.profit)}`)}</tr>`).join(''),
        foot: '', empty: 'Is samay mein koi kharid ya bikri nahi.',
        pdf: { head: ['Item', 'Supplier', 'Kharid qty', 'Kharid ₹', 'Bikri qty', 'Bikri ₹', 'Avg kharid', 'Avg bikri', 'Munafa'], right: [2, 3, 4, 5, 6, 7, 8],
          body: KV.map((g) => [g.label, [...g.sup].join(', '), g.bq ? nf(g.bq) : '', g.bq ? rs(g.ba) : '', g.sq ? nf(g.sq) : '', g.sq ? rs(g.sa) : '', g.avgB ? rs(g.avgB) : '', g.avgS ? rs(g.avgS) : '', g.profit === null ? '—' : rs(g.profit)]) } };
    } else if (L.pl === 'supplier') {
      V = { head: [th('Supplier'), th('Bills', 1), th('Kharid (bina GST)', 1), th('GST', 1), th('Total', 1), th('Diya', 1), th('Baaki', 1)].join(''),
        rows: SV.map((g) => `<tr class="border-b border-slate-100">${td(`<b>${esc(g.label)}</b>`)}${td(nf(g.n), 'text-right')}${td(rs(g.buy), 'text-right whitespace-nowrap')}${td(rs(g.gst), 'text-right whitespace-nowrap')}${td(rs(g.total), 'text-right whitespace-nowrap font-semibold')}${td(rs(g.paid), 'text-right whitespace-nowrap text-emerald-700')}${td(rs(g.due), `text-right whitespace-nowrap ${g.due > 0 ? 'text-red-700 font-semibold' : ''}`)}</tr>`).join(''),
        foot: SV.length ? `<tr class="border-t-2 border-slate-800 font-bold">${td('Total')}${td(nf(K.n), 'text-right')}${td(rs(K.buy), 'text-right')}${td(rs(K.gst), 'text-right')}${td(rs(K.total), 'text-right')}${td(rs(r2(K.total - K.due)), 'text-right')}${td(rs(K.due), 'text-right')}</tr>` : '',
        empty: purs ? 'Is samay mein koi purchase nahi.' : 'Purchase ka database update abhi baaki hai.',
        pdf: { head: ['Supplier', 'Bills', 'Kharid (bina GST)', 'GST', 'Total', 'Diya', 'Baaki'], right: [1, 2, 3, 4, 5, 6], body: SV.map((g) => [g.label, nf(g.n), rs(g.buy), rs(g.gst), rs(g.total), rs(g.paid), rs(g.due)]),
          foot: ['Total', nf(K.n), rs(K.buy), rs(K.gst), rs(K.total), rs(r2(K.total - K.due)), rs(K.due)] } };
    } else {
      const lab = L.pl === 'party' ? 'Party' : L.pl === 'day' ? 'Din' : 'Item', IV = L.pl === 'item' || !grp[L.pl];
      /* v61: every view shows the rates — bikri rate (bina GST, average) and kharid rate per item */
      const srate = (x) => (x.q > 0 ? r2(x.sale / x.q) : 0);
      const its = (g) => [...g.its.values()].sort((a, b2) => b2.sale - a.sale);
      const lineH = (x) => `<div class="whitespace-nowrap">${esc(x.name)} · <b>${nf(x.q)}</b> × <span class="text-blue-800">${rs(srate(x))}</span> <span class="text-slate-400">/</span> <span class="text-emerald-800">${x.pr > 0 ? rs(x.pr) : '—'}</span></div>`;
      const lineT = (x) => `${x.name}: ${nf(x.q)} × ${rs(srate(x))} (kharid ${x.pr > 0 ? rs(x.pr) : '—'})`;
      const mg = (g) => (g.saleKnown ? `${Math.round((g.profit / g.saleKnown) * 1000) / 10}%` : '—');
      const one = (g) => its(g)[0] || { q: 0, sale: 0, pr: 0 };
      V = { head: [th(lab), ...(IV ? [th('Qty', 1), th('Bikri rate', 1), th('Kharid rate', 1)] : [th('Maal · qty × bikri rate / kharid rate')]), th('Bikri', 1), th('Kharid', 1), th('Munafa', 1), th('Margin', 1)].join(''),
        rows: G.map((g) => `<tr class="border-b border-slate-100 align-top"><td class="${PK.cls.td}"><b>${esc(g.label)}</b>${g.unknownSale ? `<div class="text-[11px] text-amber-700">${rs(g.unknownSale)} bina kharid rate</div>` : ''}</td>
              ${IV ? `<td class="${PK.cls.td} text-right whitespace-nowrap">${nf(g.q)}</td><td class="${PK.cls.td} text-right whitespace-nowrap text-blue-800">${rs(srate(one(g)))}</td><td class="${PK.cls.td} text-right whitespace-nowrap text-emerald-800">${one(g).pr > 0 ? rs(one(g).pr) : '—'}</td>`
                : `<td class="${PK.cls.td} text-xs text-slate-600">${its(g).slice(0, 8).map(lineH).join('')}${g.its.size > 8 ? `<div class="text-slate-400">+${nf(g.its.size - 8)} aur</div>` : ''}</td>`}
              <td class="${PK.cls.td} text-right whitespace-nowrap">${rs(g.sale)}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${g.saleKnown ? rs(g.cost) : '—'}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold ${pc(g.profit)}">${g.saleKnown ? rs(g.profit) : '—'}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${mg(g)}</td></tr>`).join(''),
        foot: G.length ? `<tr class="border-t-2 border-slate-800 font-bold"><td class="${PK.cls.td}">Total</td>${IV ? `<td class="${PK.cls.td}"></td><td class="${PK.cls.td}"></td><td class="${PK.cls.td}"></td>` : `<td class="${PK.cls.td}"></td>`}<td class="${PK.cls.td} text-right">${rs(T.sale)}</td><td class="${PK.cls.td} text-right">${rs(T.cost)}</td><td class="${PK.cls.td} text-right ${tone}">${rs(profit)}</td><td class="${PK.cls.td} text-right">${T.saleKnown ? `${pct}%` : '—'}</td></tr>` : '',
        empty: 'Is samay mein koi bikri nahi.',
        pdf: IV
          ? { head: [lab, 'Qty', 'Bikri rate', 'Kharid rate', 'Bikri (bina GST)', 'Kharid (cost)', 'Munafa', 'Margin'], right: [1, 2, 3, 4, 5, 6, 7],
            body: G.map((g) => [g.label, nf(g.q), rs(srate(one(g))), one(g).pr > 0 ? rs(one(g).pr) : '—', rs(g.sale), g.saleKnown ? rs(g.cost) : '—', g.saleKnown ? rs(g.profit) : '—', mg(g)]),
            foot: ['Total', '', '', '', rs(T.sale), rs(T.cost), rs(profit), T.saleKnown ? `${pct}%` : '—'] }
          : { head: [lab, 'Maal · qty × bikri rate (kharid rate)', 'Bikri (bina GST)', 'Kharid (cost)', 'Munafa', 'Margin'], right: [2, 3, 4, 5],
            body: G.map((g) => [g.label, its(g).map(lineT).join('\n'), rs(g.sale), g.saleKnown ? rs(g.cost) : '—', g.saleKnown ? rs(g.profit) : '—', mg(g)]),
            foot: ['Total', '', rs(T.sale), rs(T.cost), rs(profit), T.saleKnown ? `${pct}%` : '—'] } };
    }
    const VIEWS = [['item', 'Item-wise'], ['party', 'Party-wise'], ['day', 'Day-wise'], ['kharid', 'Kharid vs Bikri'], ['supplier', 'Supplier-wise']];
    const vName = (VIEWS.find((x) => x[0] === L.pl) || VIEWS[0])[1];
    body.innerHTML = `
      <div class="space-y-4">
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Bikri (bina GST)', rs(T.sale), `${nf(T.bills.size)} bills · GST ${rs(T.gst)}`, ''], ['Kharid (cost)', rs(T.cost), 'bika maal × kharid rate', ''],
             [profit >= 0 ? 'Munafa (profit)' : 'Nuksaan (loss)', rs(Math.abs(profit)), T.saleKnown ? `${pct}% margin` : '—', tone], ['Kharid rate nahi', nf(T.unknown), T.unknown ? `${rs(T.unknownSale)} ki bikri ginti se bahar` : 'Sab items mein hai 👍', T.unknown ? 'text-amber-700' : '']]
            .map(([l, v, s2, cl]) => `<div class="rounded-xl border border-slate-200 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${cl}">${v}</div><div class="text-[11px] text-slate-400">${s2}</div></div>`).join('')}
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
          ${[['Purchase bills (kharid)', purs ? rs(K.total) : '—', purs ? `${nf(K.n)} bill · bina GST ${rs(K.buy)}` : 'database update baaki', ''], ['Supplier ko diya', purs ? rs(r2(K.total - K.due)) : '—', 'in bills ka', 'text-emerald-700'],
             ['Supplier ko dena', purs ? rs(K.due) : '—', 'in bills ka baaki', K.due > 0 ? 'text-red-700' : ''], ['Stock ki keemat', rs(stockVal), 'aaj ka stock × kharid rate', '']]
            .map(([l, v, s2, cl]) => `<div class="rounded-xl border border-slate-200 bg-slate-50 p-3"><div class="text-xs text-slate-500">${l}</div><div class="font-head text-xl font-extrabold ${cl}">${v}</div><div class="text-[11px] text-slate-400">${esc(s2)}</div></div>`).join('')}
        </div>
        ${missing.size && (L.pl === 'item' || L.pl === 'party' || L.pl === 'day') ? `<p class="text-xs text-amber-700 leading-snug">Inka kharid rate nahi hai, isliye munafa mein nahi gine: ${[...missing.keys()].slice(0, 12).map(esc).join(', ')}${missing.size > 12 ? ` +${nf(missing.size - 12)}` : ''}. Purchase bill banaiye ya Stock page par item → Edit → “Kharid rate” bhariye.</p>` : ''}
        <p class="text-[11px] text-slate-500">${L.pl === 'kharid' ? 'Munafa = bikri (bina GST) − bika qty × is samay ka average kharid rate (purchase bills se; na ho to item ka kharid rate).' : 'Munafa = bikri (bina GST) − (qty × aaj ka kharid rate). Kharcha (kiraya, salary, transport) isme nahi juda.'}</p>
        <div class="flex flex-wrap gap-2">${VIEWS.map(([k, l]) => `<button data-pl="${k}" class="${PK.cls.btnSm} ${L.pl === k ? 'bg-wa text-white' : 'bg-slate-100 hover:bg-slate-200'}">${l}</button>`).join('')}
          <span class="flex flex-wrap gap-2 ml-auto">${PK.share.buttons('plsh', { csv: true })}</span></div>
        <div class="overflow-x-auto"><table class="w-full text-sm min-w-[560px]">
          <thead><tr class="border-b border-slate-200">${V.head}</tr></thead>
          <tbody>${V.rows || `<tr><td colspan="7" class="${PK.cls.td} text-center text-slate-500 py-6">${esc(V.empty)}</td></tr>`}</tbody>
          ${V.foot ? `<tfoot>${V.foot}</tfoot>` : ''}
        </table></div>
      </div>`;
    body.querySelectorAll('[data-pl]').forEach((b) => (b.onclick = () => { L.pl = b.dataset.pl; plTab(body, c); }));
    const text = () => `*${c.business_name || ''}*\nMunafa / Nuksaan · ${day(L.from)} – ${day(L.to)}\n\nBikri (bina GST): ${rs(T.sale)}\nKharid (bika maal): ${rs(T.cost)}\n*${profit >= 0 ? 'Munafa' : 'Nuksaan'}: ${rs(Math.abs(profit))}*${T.saleKnown ? ` (${pct}%)` : ''}\n${purs ? `\nPurchase bills: ${rs(K.total)} (${nf(K.n)})\nSupplier ko dena: ${rs(K.due)}` : ''}\nStock ki keemat: ${rs(stockVal)}\n\n${vName}:\n${V.pdf.body.slice(0, 15).map((r) => `• ${r.filter((x) => x !== '').map((x) => String(x).replace(/\n/g, '; ')).join(' · ')}`).join('\n')}${V.pdf.body.length > 15 ? `\n… +${V.pdf.body.length - 15}` : ''}`;
    PK.share.bind(body, 'plsh', {
      text,
      pdf: () => ({ title: `Munafa / Nuksaan — ${vName}`, fileName: `profit-${L.pl}-${L.from}-${L.to}`, subtitle: `${day(L.from)} – ${day(L.to)}`, wide: true,
        lines: [`Bikri (bina GST) ${rs(T.sale)} · Kharid (bika maal) ${rs(T.cost)} · ${profit >= 0 ? 'Munafa' : 'Nuksaan'} ${rs(Math.abs(profit))}${T.saleKnown ? ` (${pct}%)` : ''}`,
          purs ? `Purchase bills ${rs(K.total)} (${nf(K.n)}) · Supplier ko dena ${rs(K.due)} · Stock ki keemat ${rs(stockVal)}` : ''],
        head: V.pdf.head, body: V.pdf.body, foot: V.pdf.foot, right: V.pdf.right }),
      csv: () => downloadCsv(`profit-${L.pl}-${L.from}-${L.to}.csv`, [V.pdf.head, ...V.pdf.body, ...(V.pdf.foot ? [V.pdf.foot] : [])]),
    });
  }

  /* ---------- page ---------- */
  PK.register('ledger', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">Pehle ek client select kariye.</div>`; return; }
      if (!L.from) { L.to = PK.u.today(); L.from = fyStart(); }
      if (L.tab === 'pl' && !canPL()) L.tab = 'party';
      const TABS = [['party', 'Party ledger'], ['sup', 'Purchase / Supplier'], ...(canPL() ? [['pl', 'Profit / Loss']] : [])];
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
      if (L.tab === 'pl') await plTab(body, c); else if (L.tab === 'sup') await supTab(body, c); else await partyTab(body, c);
    },
  });
  /** open one party's khata from anywhere (Parties page button) */
  PK.openLedger = (partyId) => { L.tab = 'party'; L.party = partyId; PK.show('ledger'); };
  PK.openSupplierLedger = (supplierId) => { L.tab = 'sup'; L.sup = supplierId ? String(supplierId) : 'all'; L.supOpen = true; PK.show('ledger'); };
})(window.PK);
