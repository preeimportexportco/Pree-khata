/* =====================================================================
   Pree Khata — plan-days.js (v17) · Plan validity by DAYS
   • Super Admin gives a shop N days (or an exact last day). The shop works till that day 23:59
     (India time) and then PAUSES BY ITSELF — the database closes the shop's data (v15 SQL) —
     until the Super Admin gives more days.
   • Owner / staff: banner when ≤ 5 days are left · "Service ruki hui hai" screen when paused
     (checked at login and every 10 minutes).
   • Super Admin: "📅 Days" in the clients table + banner on a shop that is paused / ending soon.
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (s) => PK.u.esc(s), nf = (n) => PK.u.nf(n);
  const DAY = 864e5;
  const fmt = (v) => { try { return new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }); } catch (e) { return String(v || ''); } };
  const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
  const addDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayDiff = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / DAY);

  /** a shop's plan right now → { state: 'none' | 'active' | 'soon' | 'paused', until, lastDay, daysLeft } */
  function info(c) {
    if (!c || !c.plan_until) return { state: 'none' };
    const until = new Date(c.plan_until), lastDay = istDay(until);
    if (until.getTime() <= Date.now()) return { state: 'paused', until, lastDay, daysLeft: 0 };
    const daysLeft = dayDiff(istDay(), lastDay) + 1;
    return { state: daysLeft <= 5 ? 'soon' : 'active', until, lastDay, daysLeft };
  }
  const lineOf = (i) => (i.state === 'none' ? 'Koi end date nahi' : i.state === 'paused' ? `⏸ Paused — ${fmt(i.until)} ko khatam` : `${fmt(i.until)} tak · ${nf(i.daysLeft)} din baaki`);
  function cellHTML(c) {
    const i = info(c), tone = { none: 'text-slate-400', active: 'text-emerald-700', soon: 'text-amber-700', paused: 'text-red-700' }[i.state];
    return `<div class="mt-1 text-[11px] font-semibold ${tone} whitespace-nowrap">${esc(lineOf(i))}</div>
      <button type="button" data-pdays="${esc(c.id)}" class="${PK.cls.btnSm} !min-h-[30px] mt-1 ${i.state === 'paused' ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-slate-100 hover:bg-slate-200'}">📅 ${i.state === 'paused' ? 'Days do (chalu karo)' : 'Days'}</button>`;
  }

  /* ---------- Super Admin: give days ---------- */
  function form(c, done) {
    const i = info(c), running = i.state === 'active' || i.state === 'soon';
    const m = PK.modal({ title: `Plan ke din – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="rounded-xl ${i.state === 'paused' ? 'bg-red-50 border border-red-200 text-red-800' : 'bg-slate-50 border border-slate-200'} p-3 text-sm">Abhi: <b>${esc(lineOf(i))}</b>${c.plan_set_at ? `<div class="text-[11px] text-slate-500 mt-0.5">Pichhli baar: ${esc(fmt(c.plan_set_at))}${c.plan_set_by ? ` · ${esc(c.plan_set_by)}` : ''}${c.plan_days_last ? ` · ${nf(c.plan_days_last)} din` : ''}</div>` : ''}</div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Kitne din? (client jitne din bole)</span>
          <input name="days" type="number" min="1" max="3660" step="1" inputmode="numeric" class="${PK.cls.input}" value="${esc(c.plan_days_last || 30)}"></label>
        <div class="flex flex-wrap gap-1.5">${[7, 15, 30, 60, 90, 180, 365].map((d) => `<button type="button" data-d="${d}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">${d} din</button>`).join('')}</div>
        ${running ? `<div class="grid gap-1.5 text-sm">
          <label class="flex items-center gap-2"><input type="radio" name="from" value="add" checked class="accent-emerald-600"> Abhi ke end date (${esc(fmt(i.until))}) ke baad jodo</label>
          <label class="flex items-center gap-2"><input type="radio" name="from" value="from_today" class="accent-emerald-600"> Aaj se ginti shuru karo</label></div>` : '<input type="hidden" name="from" value="from_today">'}
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Ya seedha last date chuniye</span><input name="date" type="date" min="${istDay()}" class="${PK.cls.input}"></label>
        <div data-prev class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm"></div>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save — service is date tak chalegi</button>
        <div class="flex flex-wrap gap-2">
          ${i.state !== 'paused' ? `<button type="button" data-pause class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">⏸ Abhi pause karo</button>` : ''}
          ${i.state !== 'none' ? `<button type="button" data-clear class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">∞ End date hatao (bina limit)</button>` : ''}
        </div>
        <p class="text-xs text-slate-500">Last date ki raat 11:59 (India time) ke baad shop apne aap ruk jayegi — owner aur staff dono ke liye. Phir se din dene par turant chalu.</p>
      </form>` });
    const f = m.el.querySelector('form'), er = m.el.querySelector('[data-err]');
    const mode = () => (f.elements.date.value ? 'until' : (f.querySelector('[name=from]:checked') || f.elements.from).value);
    const lastDay = () => {
      if (f.elements.date.value) return f.elements.date.value;
      const d = Math.max(1, Math.floor(Number(f.elements.days.value) || 0));
      const base = mode() === 'add' && running ? i.lastDay : addDays(istDay(), -1);
      return addDays(base, d);
    };
    const prev = () => {
      const ld = lastDay(), total = dayDiff(istDay(), ld) + 1;
      m.el.querySelector('[data-prev]').innerHTML = `Service chalegi: <b>${esc(fmt(`${ld}T12:00:00+05:30`))} (raat 11:59) tak</b> · aaj se ${nf(total)} din`;
    };
    f.addEventListener('input', prev); f.addEventListener('change', prev);
    f.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => { f.elements.days.value = b.dataset.d; f.elements.date.value = ''; prev(); }));
    prev();
    const run = async (p) => {
      er.classList.add('hidden');
      const { data, error } = await PK.sb.rpc('pk_plan_set', p);
      if (error) { er.textContent = /pk_plan_set|does not exist|schema cache/i.test(error.message) ? 'Pehle supabase/v15-upgrade.sql chalaiye.' : error.message; er.classList.remove('hidden'); return; }
      const patch = { plan_until: data.plan_until, plan_set_at: new Date().toISOString(), ...(p.p_days ? { plan_days_last: p.p_days } : {}) };
      PK.updateClientLocal(c.id, patch);
      const ni = info({ ...c, ...patch });
      PK.toast(`${c.business_name}: ${lineOf(ni)}`); m.close(); if (done) done();
    };
    f.onsubmit = (e) => {
      e.preventDefault();
      const md = mode();
      if (md === 'until') return run({ p_client: String(c.id), p_mode: 'until', p_days: null, p_date: f.elements.date.value });
      const d = Math.floor(Number(f.elements.days.value) || 0);
      if (d < 1) { er.textContent = 'Din daaliye (1 ya zyada)'; er.classList.remove('hidden'); return; }
      return run({ p_client: String(c.id), p_mode: md, p_days: d, p_date: null });
    };
    const pz = f.querySelector('[data-pause]'); if (pz) pz.onclick = async () => { if (await PK.confirm({ title: `${c.business_name} — abhi pause karein?`, html: 'Owner aur staff turant app use nahi kar payenge, jab tak aap phir se din na dein.', okLabel: 'Haan, pause karo' })) run({ p_client: String(c.id), p_mode: 'pause', p_days: null, p_date: null }); };
    const cl = f.querySelector('[data-clear]'); if (cl) cl.onclick = () => run({ p_client: String(c.id), p_mode: 'clear', p_days: null, p_date: null });
  }

  /* ---------- owner / staff: my plan ---------- */
  let mine = null, mineAt = 0;
  async function myPlan(force) {
    if (!force && mine && Date.now() - mineAt < 60000) return mine;
    try { const { data, error } = await PK.sb.rpc('pk_my_plan'); mine = error ? null : data; } catch (e) { mine = null; }
    mineAt = Date.now(); return mine;
  }
  /** paused → show why (instead of "Account band hai" / empty pages) · true = shown */
  async function pausedScreen(force) {
    if (PK.isAdmin && PK.isAdmin()) return false;
    const p = await myPlan(force);
    if (!p || !p.expired) return false;
    const v = document.getElementById('view'); if (!v) return true;
    v.innerHTML = `<div class="${PK.cls.card} p-6 max-w-xl mx-auto mt-8 text-center" data-plan-paused>
      <div class="text-5xl mb-2" aria-hidden="true">⏸</div>
      <h2 class="font-head text-2xl font-bold mb-1">Service abhi ruki hui hai</h2>
      <p class="text-slate-600"><b>${esc(p.business || '')}</b> ka plan <b>${esc(fmt(p.plan_until))}</b> ko khatam ho gaya.</p>
      <p class="text-slate-600 mt-1">Aapka sab data surakshit hai. Pree Khata team se renew karaiye — din milte hi app turant chalu ho jayega.</p>
      <button type="button" data-plan-recheck class="${PK.cls.btn} mt-4 bg-wa text-white hover:bg-wa-dark">↻ Renew ho gaya? Dobara check kariye</button></div>`;
    v.querySelector('[data-plan-recheck]').onclick = async () => { const q = await myPlan(true); if (q && !q.expired) location.reload(); else PK.toast('Abhi bhi paused hai — Pree Khata team se baat kariye', 'warn'); };
    return true;
  }
  function soonBanner(text, tone, btn) {
    const v = document.getElementById('view'); if (!v || v.querySelector('[data-plan-banner]') || v.querySelector('[data-plan-paused]')) return;
    const div = document.createElement('div');
    div.dataset.planBanner = '1';
    div.className = `mb-3 rounded-xl border px-3 py-2 text-sm flex flex-wrap items-center gap-2 ${tone === 'red' ? 'bg-red-50 border-red-300 text-red-800' : 'bg-amber-50 border-amber-300 text-amber-900'}`;
    div.innerHTML = `<span class="flex-1 min-w-[200px]">${text}</span>${btn || ''}`;
    v.prepend(div);
  }
  async function banner() {
    const c = PK.client && PK.client();
    if (PK.isAdmin && PK.isAdmin()) {
      const i = info(c); if (!c || (i.state !== 'paused' && i.state !== 'soon')) return;
      soonBanner(i.state === 'paused' ? `⏸ <b>${esc(c.business_name)}</b> ka plan ${esc(fmt(i.until))} ko khatam — client ke liye service ruki hui hai.` : `⏳ <b>${esc(c.business_name)}</b> ka plan ${nf(i.daysLeft)} din mein khatam (${esc(fmt(i.until))}).`,
        i.state === 'paused' ? 'red' : 'amber', `<button type="button" data-plan-give class="${PK.cls.btnSm} bg-white border border-slate-300">📅 Days do</button>`);
      const b = document.querySelector('[data-plan-give]'); if (b) b.onclick = () => form(c, () => PK.show(location.hash.slice(1) || 'bot'));
      return;
    }
    const p = await myPlan();
    if (!p) return;
    if (p.expired) { pausedScreen(); return; }
    if (p.days_left !== null && p.days_left !== undefined && p.days_left <= 5) soonBanner(`⏳ Aapka plan <b>${nf(p.days_left)} din</b> mein khatam hoga (${esc(fmt(p.plan_until))}). Service chalti rahe — Pree Khata team se renew karaiye.`, 'amber');
  }

  // every page: banner (ending soon / paused) after it is drawn — PK.show lives in config.js, so it is wrapped here
  const show0 = PK.show;
  if (typeof show0 === 'function') {
    PK.show = async function (...a) { const r = await show0.apply(this, a); try { await banner(); } catch (e) { /* banner is best-effort */ } return r; };
  }
  // owner / staff: notice a pause while the app stays open
  setInterval(async () => { if (PK.state && PK.state.profile && !(PK.isAdmin && PK.isAdmin()) && document.visibilityState === 'visible') { const p = await myPlan(true); if (p && p.expired && !document.querySelector('[data-plan-paused]')) pausedScreen(); } }, 10 * 60000);

  PK.planDays = { info, cellHTML, form, myPlan, pausedScreen, lineOf };
})(window.PK);
