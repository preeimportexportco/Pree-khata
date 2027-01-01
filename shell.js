/* =====================================================================
   Pree Khata — shell.js
   App shell behaviour: mobile sidebar drawer, global "Search anything…",
   notification bell (low stock, pending E-Way Bills, plan due).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num } = PK.u;
  const $ = (id) => document.getElementById(id);

  /* ---------- Mobile drawer ---------- */
  function setDrawer(open) {
    const sb = $('sidebar'), ov = $('side-overlay'), btn = $('menu-btn');
    if (!sb) return;
    sb.classList.toggle('-translate-x-full', !open);
    ov.classList.toggle('hidden', !open);
    btn && btn.setAttribute('aria-expanded', String(open));
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('#menu-btn')) setDrawer(true);
    else if (e.target.closest('#side-overlay') || e.target.closest('#side-close')) setDrawer(false);
  });
  PK.on('nav:click', () => setDrawer(false));

  /* ---------- v53: phone Back button ----------
     The app keeps one extra history step. Back then: closes a popup → closes the menu → goes to the home
     screen → if a bill is still open it stays (message) → otherwise "press Back again to exit". */
  let guardOn = false, exitAt = 0;
  const arm = () => { if (guardOn || !PK.state.profile) return; try { history.pushState({ pkGuard: 1 }, '', location.href); guardOn = true; } catch (e) { /* ignore */ } };
  PK.on('view:changed', arm);
  document.addEventListener('pointerdown', arm, { capture: true, passive: true });
  window.addEventListener('popstate', () => {
    if (!guardOn) return;
    guardOn = false;
    if (!PK.state.profile) return;
    const wraps = document.querySelectorAll('#modal-root .modal-wrap');
    if (wraps.length) { const x = wraps[wraps.length - 1].querySelector('[data-close]'); if (x) x.click(); else wraps[wraps.length - 1].remove(); return arm(); }
    const sb = $('sidebar');
    if (sb && !sb.classList.contains('-translate-x-full') && window.innerWidth < 1024) { setDrawer(false); return arm(); }
    if (PK.state.view && PK.state.view !== 'bot' && !(PK.isAdmin() && !PK.state.clientId)) { PK.show('bot'); return arm(); }
    if ((PK.botPending && PK.botPending()) || (PK.manual && PK.manual.dirty && PK.manual.dirty() && !(PK.purchase && PK.purchase.tab() === 'purchase')) || (PK.purchase && PK.purchase.dirty && PK.purchase.dirty())) { PK.toast('Bill abhi khula hai — save ya cancel kariye. (Bill chat mein rakha hai)', 'warn'); return arm(); }
    if (Date.now() - exitAt < 2500) { try { history.back(); } catch (e) { /* ignore */ } return; }
    exitAt = Date.now(); PK.toast('Bahar jaane ke liye dobara Back dabaiye'); arm();
  });

  /* ---------- v29: computer sidebar rail (icons only, opens on hover) ---------- */
  const RAIL = 'pk.side.rail';
  const railSaved = () => { try { return localStorage.getItem(RAIL) !== '0'; } catch (e) { return true; } };   // default: rail
  function applyRail(on) {
    document.documentElement.classList.toggle('pk-rail', on);
    const b = $('side-pin'); if (!b) return;
    b.setAttribute('aria-pressed', String(!on));
    b.title = on ? 'Menu hamesha khula rakhein' : 'Menu chhota karke sirf icons dikhayein';
    const t = b.querySelector('.pk-side-text'); if (t) t.textContent = on ? 'Menu khula rakho' : 'Menu chhota karo';
    const ic = b.querySelector('svg'); if (ic) ic.style.transform = on ? 'rotate(180deg)' : '';
  }
  applyRail(railSaved());
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#side-pin'); if (!b) return;
    const on = !document.documentElement.classList.contains('pk-rail');
    try { localStorage.setItem(RAIL, on ? '1' : '0'); } catch (x) { /* storage blocked */ }
    applyRail(on);
    b.blur();
  });

  /* ---------- Global search ---------- */
  const PAGES = [['bot', 'Dashboard'], ['stock', 'Stock & Warehouses'], ['parties', 'Parties / Udhaar'], ['reports', 'Reports'], ['ledger', 'Ledger · party khata · profit'], ['history', 'History · kya kab add hua'], ['eway', 'E-Way Bills'], ['access', 'Access · devices · permissions'], ['staff', 'Staff Logins'], ['aifee', 'AI Fee'], ['wallet', 'Wallet'], ['admin', 'Super Admin Panel']];
  let seq = 0;
  const box = () => $('search-results');
  function closeSearch() { const b = box(); if (b) { b.classList.add('hidden'); b.innerHTML = ''; } $('global-search') && $('global-search').setAttribute('aria-expanded', 'false'); }
  const group = (title, rows) => (rows.length ? `<div class="px-3 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">${esc(title)}</div>${rows.join('')}` : '');
  const row = (attrs, main, sub = '') => `<button type="button" ${attrs} class="w-full text-left px-3 py-2 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none flex justify-between gap-3"><span class="font-semibold text-sm truncate">${main}</span><span class="text-xs text-slate-500 whitespace-nowrap">${sub}</span></button>`;

  async function runSearch(q) {
    const my = ++seq;
    const t = q.trim().toLowerCase();
    if (t.length < 2) return closeSearch();
    const S = PK.state, c = PK.client(), out = [];
    const pages = PAGES.filter(([v, l]) => l.toLowerCase().includes(t) && (!['admin', 'wallet'].includes(v) || PK.isAdmin()) && (!['staff', 'access', 'aifee'].includes(v) || PK.canManageStaff()));
    out.push(group('Pages', pages.map(([v, l]) => row(`data-go="${v}"`, esc(l)))));
    if (PK.isAdmin()) out.push(group('Clients', S.clients.filter((x) => `${x.business_name} ${x.owner_name || ''}`.toLowerCase().includes(t)).slice(0, 6).map((x) => row(`data-client="${esc(x.id)}"`, esc(x.business_name), 'Login as Client'))));
    if (c) {
      out.push(group('Parties', S.parties.filter((p) => `${p.name} ${p.phone || ''}`.toLowerCase().includes(t)).slice(0, 6).map((p) => row(`data-party="${esc(p.name)}"`, esc(p.name), num(p.udhaar_balance) > 0 ? `Udhaar ${rs(p.udhaar_balance)}` : ''))));
      out.push(group('Items', S.items.filter((i) => `${i.name} ${i.hsn_code || ''}`.toLowerCase().includes(t)).slice(0, 6).map((i) => row(`data-item="${esc(i.name)}"`, esc(i.name), `Stock ${nf(i.stock)} ${esc(i.unit || '')}`))));
    }
    renderResults(out);
    if (c) {
      const safe = t.replace(/[^\p{L}\p{N} ./-]/gu, '').trim();
      if (safe.length >= 2) {
        try {
          const { data } = await PK.sb.from('bills').select('invoice_no,party_name,item_name,total_amount,sale_date')
            .eq('client_id', c.id).or(`party_name.ilike.%${safe}%,item_name.ilike.%${safe}%,invoice_no.ilike.%${safe}%,created_by_name.ilike.%${safe}%`)
            .order('sale_date', { ascending: false }).limit(8);
          if (my !== seq) return;
          const seen = new Set();
          const bills = (data || []).filter((b) => { const k = b.invoice_no || `${b.sale_date}|${b.party_name}`; if (seen.has(k)) return false; seen.add(k); return true; });
          out.push(group('Bills', bills.map((b) => row(`data-inv="${esc(b.invoice_no || '')}" data-date="${esc(b.sale_date)}" data-pname="${esc(b.party_name)}"`, `${esc(b.party_name)} · ${esc(b.item_name)}`, `${esc(b.invoice_no || '')} · ${rs(b.total_amount)}`))));
          renderResults(out);
        } catch (e) { /* search is best-effort */ }
      }
    }
  }
  function renderResults(parts) {
    const b = box(); if (!b) return;
    const html = parts.join('');
    b.innerHTML = html || '<div class="p-4 text-sm text-slate-500">Kuch nahi mila</div>';
    b.classList.remove('hidden');
    $('global-search').setAttribute('aria-expanded', 'true');
  }
  document.addEventListener('input', (e) => { if (e.target.id === 'global-search') debounced(e.target.value); });
  const debounced = PK.u.debounce((v) => runSearch(v), 220);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeSearch(); closeBell(); }
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { const g = $('global-search'); if (g && !$('app-shell').classList.contains('hidden')) { e.preventDefault(); g.focus(); } }
  });
  document.addEventListener('click', async (e) => {
    const b = box();
    if (b && !b.contains(e.target) && e.target.id !== 'global-search') closeSearch();
    const hit = e.target.closest('#search-results button'); if (!hit) return;
    const d = hit.dataset; closeSearch(); $('global-search').value = '';
    if (d.go) return PK.show(d.go);
    if (d.client) return PK.loginAsClient(d.client);
    if (d.party) { (PK.dataTable.state.parties = PK.dataTable.state.parties || { q: '', sort: null, dir: -1 }).q = d.party; return PK.show('parties'); }
    if (d.item) { (PK.dataTable.state.sw = PK.dataTable.state.sw || { q: '', sort: null, dir: -1 }).q = d.item; return PK.show('stock'); }
    if (d.date !== undefined) {
      let q = PK.sb.from('bills').select('*').eq('client_id', PK.state.clientId);
      q = d.inv ? q.eq('invoice_no', d.inv) : q.eq('sale_date', d.date).eq('party_name', d.pname);
      const rows = await PK.db.run(q);
      if (rows.length && PK.showInvoice) PK.showInvoice(rows);
    }
  });

  /* ---------- Notifications ---------- */
  let notes = [];
  function closeBell() { const p = $('bell-panel'); if (p) p.classList.add('hidden'); $('bell-btn') && $('bell-btn').setAttribute('aria-expanded', 'false'); }
  async function computeNotes() {
    const out = [], c = PK.client(), S = PK.state;
    if (c) {
      const low = S.items.filter((i) => num(i.stock) < PK.C.LOW_STOCK);
      if (low.length) out.push({ tone: 'amber', title: `${low.length} item ka stock kam hai`, sub: low.slice(0, 3).map((i) => i.name).join(', '), go: 'stock' });
      { const pi = PK.planDays ? PK.planDays.info(c) : { state: 'none' };
        if (pi.state === 'paused') out.push({ tone: 'red', title: 'Plan ke din khatam — service ruki hui', sub: PK.isAdmin() ? `${c.business_name} · 📅 Days dijiye` : 'Pree Khata team se renew karaiye', go: PK.isAdmin() ? 'admin' : null });
        else if (pi.state === 'soon') out.push({ tone: 'amber', title: `Plan ${pi.daysLeft} din mein khatam`, sub: PK.isAdmin() ? c.business_name : 'Pree Khata team se renew karaiye', go: PK.isAdmin() ? 'admin' : null }); }
      if (c.plan_status && c.plan_status !== 'Active') out.push({ tone: c.plan_status === 'Suspended' ? 'red' : 'amber', title: `Plan: ${c.plan_status}`, sub: PK.isAdmin() ? c.business_name : 'Pree Khata team se sampark kariye', go: PK.isAdmin() ? 'admin' : null });
      try {
        const [gte, lt] = PK.dateBounds(PK.u.addDays(PK.u.today(), -29), PK.u.today());
        const { data } = await PK.sb.from('bills').select('invoice_no,total_amount,eway_bill_no,eway_status,sale_date,party_name').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt);
        const inv = {};
        for (const b of data || []) { const k = b.invoice_no || `${b.sale_date}|${b.party_name}`; const g = (inv[k] = inv[k] || { t: 0, ewb: false }); g.t += num(b.total_amount); if (b.eway_bill_no && b.eway_status !== 'CANCELLED') g.ewb = true; }
        const pend = Object.values(inv).filter((g) => g.t > PK.C.EWAY_LIMIT && !g.ewb).length;
        if (pend) out.push({ tone: 'red', title: `${pend} bill par E-Way Bill pending`, sub: `₹${nf(PK.C.EWAY_LIMIT)} se upar ke bills`, go: 'eway' });
      } catch (e) { /* ignore */ }
    } else if (PK.isAdmin()) {
      const due = S.clients.filter((x) => x.plan_status === 'Payment Due');
      if (PK.planDays) {
        const ps = S.clients.filter((x) => PK.planDays.info(x).state === 'paused'), sn = S.clients.filter((x) => PK.planDays.info(x).state === 'soon');
        if (ps.length) out.push({ tone: 'red', title: `${ps.length} client ka plan khatam — service ruki`, sub: ps.slice(0, 3).map((x) => x.business_name).join(', '), go: 'admin' });
        if (sn.length) out.push({ tone: 'amber', title: `${sn.length} client ka plan 5 din mein khatam`, sub: sn.slice(0, 3).map((x) => `${x.business_name} (${PK.planDays.info(x).daysLeft} din)`).join(', '), go: 'admin' });
      }
      if (due.length) out.push({ tone: 'amber', title: `${due.length} client ka payment due`, sub: due.slice(0, 3).map((x) => x.business_name).join(', '), go: 'admin' });
      if (!S.clients.length) out.push({ tone: 'blue', title: 'Pehla client add kariye', sub: 'Super Admin Panel → + Add Client', go: 'admin' });
    }
    if (PK.isAdmin()) {       // v26: AI failures (Super Admin → AI Setup keys)
      try {
        const r = await PK.api('admin', { action: 'ai_alerts' });
        for (const a of (r.alerts || []).slice(0, 3)) out.unshift({ tone: 'red', title: `AI fail: ${a.label} — ${a.job === 'stt' ? 'voice → text' : 'AI brain'} (${a.count}×)`, sub: `${a.last.backup_used ? 'Gemini backup se kaam chala · ' : ''}${a.last.error || ''}`.slice(0, 120), go: 'admin', tab: 'aikeys' });
      } catch (e) { /* before v20 SQL / offline */ }
    }
    notes = out;
    const cnt = $('bell-count');
    if (cnt) { cnt.textContent = String(out.length); cnt.classList.toggle('hidden', !out.length); cnt.style.display = out.length ? 'grid' : ''; }
  }
  const refreshNotes = PK.u.debounce(() => computeNotes().catch(() => {}), 400);
  PK.refreshNotes = refreshNotes;
  PK.on('client:changed', refreshNotes);
  PK.on('chrome:rendered', refreshNotes);
  PK.on('bill:saved', refreshNotes);
  document.addEventListener('click', (e) => {
    const p = $('bell-panel'); if (!p) return;
    if (e.target.closest('#bell-btn')) {
      const open = p.classList.contains('hidden');
      const dot = { amber: 'bg-amber-500', red: 'bg-red-500', blue: 'bg-wa' };
      p.innerHTML = `<div class="px-4 py-3 border-b border-slate-100 font-bold">Notifications</div>${notes.length ? notes.map((n, i) => `<button type="button" data-note="${i}" class="w-full text-left px-4 py-3 hover:bg-slate-50 flex gap-3 border-b border-slate-50 last:border-0"><span class="mt-1.5 w-2 h-2 rounded-full flex-none ${dot[n.tone] || 'bg-slate-400'}"></span><span><span class="block text-sm font-semibold">${esc(n.title)}</span><span class="block text-xs text-slate-500">${esc(n.sub || '')}</span></span></button>`).join('') : '<div class="px-4 py-6 text-sm text-slate-500 text-center">Sab theek hai — koi alert nahi</div>'}`;
      p.classList.toggle('hidden', !open);
      $('bell-btn').setAttribute('aria-expanded', String(open));
      return;
    }
    const n = e.target.closest('[data-note]');
    if (n) { const note = notes[Number(n.dataset.note)]; closeBell(); if (note && note.tab) { try { sessionStorage.setItem('pk-ad-tab', note.tab); } catch (x) { /* ignore */ } if (PK.adminTab) PK.adminTab(note.tab); } if (note && note.go) PK.show(note.go); return; }
    if (!p.contains(e.target)) closeBell();
  });
})(window.PK);
