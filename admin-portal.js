/* =====================================================================
   Pree Khata — admin-portal.js
   Super Admin: client overview, plan status, GST ON/OFF, add/edit client (monogram badge —
   clients have no logo upload), subscription plans, AI wallet (v6), your master brand logo,
   "Login as Client" support mode, v7: Customer Support card editor, plan requests / sign-up leads.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num } = PK.u;
  const r4 = (n) => Math.round(num(n) * 10000) / 10000;

  /* v6.1 — a phone / browser tab opened BEFORE a new deploy keeps the old page in memory and then
     loads this new file → missing helpers (e.g. "Cannot read properties of undefined (reading 'list')").
     1) such a tab refreshes itself once;  2) branding.js (PK.plans) is loaded on demand if missing. */
  const BUILD = '74';
  if (window.PK_BUILD !== BUILD) {
    try { if (sessionStorage.getItem('pk.reload') !== BUILD) { sessionStorage.setItem('pk.reload', BUILD); location.reload(); } } catch (e) { /* storage blocked */ }
  }
  /** red count on the sidebar "Super Admin Panel" item */
  const BADGE = { signup: 0, staff: 0 };
  function setSignupBadge(n, kind = 'signup') {
    BADGE[kind] = n || 0; n = BADGE.signup + BADGE.staff;
    const nav = document.querySelector('#sidebar [data-view="admin"]') || document.querySelector('[data-view="admin"]');
    if (!nav) return;
    let b = nav.querySelector('[data-su-badge]');
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.dataset.suBadge = '1'; b.className = 'ml-auto min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs font-bold grid place-items-center'; nav.appendChild(b); }
    b.textContent = n > 99 ? '99+' : String(n); b.title = [BADGE.signup ? `${BADGE.signup} new sign-up request` : '', BADGE.staff ? `${BADGE.staff} staff approval` : ''].filter(Boolean).join(' · ');
  }
  const ensureBranding = () => (PK.plans ? Promise.resolve() : new Promise((res) => {
    const sc = document.createElement('script'); sc.src = `branding.js?v=${BUILD}`; sc.onload = sc.onerror = () => res(); document.head.appendChild(sc);
    setTimeout(res, 6000);
  }));
  /** still no helpers (offline / blocked) → friendly card instead of a crash */
  const staleCard = (root) => {
    root.innerHTML = `<div class="${PK.cls.card} p-6 max-w-xl"><h2 class="font-head text-2xl font-bold mb-2">Naya version aaya hai</h2><p class="text-slate-600 mb-4">Yeh page purane version ka hai. Ek baar refresh kariye.</p><button data-reload class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">Refresh page</button></div>`;
    root.querySelector('[data-reload]').onclick = () => location.reload();
  };
  const A = { q: '', plan: 'all', tab: (() => { try { return sessionStorage.getItem('pk-ad-tab') || 'main'; } catch (e) { return 'main'; } })(), closed: new Set() };
  PK.adminTab = (id) => { A.tab = id; };   // v26: the bell opens a tab (e.g. AI Setup keys)
  /* v8: 9 sections (tabs) — each with collapsible sub-sections (toggle-into-toggle) */
  const IC = (d) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const TABS = [
    ['main', 'Main', IC('<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>')],
    ['plans', 'Subscription Plans', IC('<path d="M12 2 15 8.5 22 9.3l-5.2 4.8 1.4 7-6.2-3.5L5.8 21l1.4-7L2 9.3 9 8.5z"/>')],
    ['ai', 'AI Fee', IC('<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9 16h6"/>')],
    ['aikeys', 'AI Setup keys', IC('<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M14.5 8.5l2 2"/><path d="M19 15v6M16 18h6"/>')],
    ['fund', 'Add Fund', IC('<rect x="2" y="6" width="20" height="14" rx="2"/><path d="M16 13h2M2 10h20"/>')],
    ['support', 'Customer Support Card', IC('<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2zM3 15a2 2 0 0 0 2 2h1v-6H5a2 2 0 0 0-2 2z"/>')],
    ['push', 'Notifications', IC('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>')],
    ['passwords', 'Password Manager', IC('<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3M17 6l3 3M15 8l2 2"/>')],
    ['leads', 'Sign Up Leads', IC('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>')],
    ['clients', 'Client Management', IC('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h10M7 17h6"/>')],
    ['ewb', 'E-Way Bill API Config', IC('<path d="M1 6h13v10H1zM14 9h4l3 3v4h-7"/><circle cx="5.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>')],
    ['admins', 'Admin Accounts', IC('<path d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z"/>')],
    ['doctor', 'Doctor', IC('<path d="M5 3v6a5 5 0 0 0 10 0V3M5 3H3M15 3h2M10 14v2a5 5 0 0 0 10 0v-3"/><circle cx="20" cy="11" r="2"/>')],
  ];
  const swBtn = (id, on, label, extra = '') => `<button type="button" ${id ? `id="${id}"` : ''} ${extra} role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" class="w-12 h-7 rounded-full relative transition flex-none ${on ? 'bg-wa' : 'bg-slate-300'}"><span class="absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? 'left-6' : 'left-1'}"></span></button>`;
  const sub = (id, title, hint, body) => `<details class="pk-sub rounded-2xl border border-slate-200 bg-white" data-sub="${id}" ${A.closed.has(id) ? '' : 'open'}>
      <summary class="flex items-center gap-3 px-4 py-3 cursor-pointer select-none min-h-[52px]"><span class="flex-1 min-w-0"><span class="block font-head text-lg font-bold leading-tight">${title}</span>${hint ? `<span class="block text-xs text-slate-500">${hint}</span>` : ''}</span>
        <svg class="pk-chev flex-none text-slate-400 transition-transform" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></summary>
      <div class="px-3 pb-4 sm:px-4">${body}</div></details>`;

  PK.register('admin', {
    adminOnly: true,
    async render(root) {
      if (!PK.isAdmin()) { root.innerHTML = ''; return; }
      await ensureBranding();
      if (!PK.plans) return staleCard(root);
      const clients = PK.state.clients;
      let logins = {}, loginErr = '', staffCount = {}, admins = [];
      let signups = [], signupErr = '';
      const from30 = PK.u.addDays(PK.u.today(), -29);
      const [gte, lt] = PK.dateBounds(from30, PK.u.today());
      // every independent read of this page runs at the same time
      const quiet = (p) => p.then((v) => ({ v }), (e) => ({ e }));
      const [suR, lgR, bR, txR] = await Promise.all([
        quiet(PK.sb.from('pk_signup_requests').select('*').eq('status', 'new').order('created_at', { ascending: false }).limit(200).then(({ data, error }) => { if (error) throw error; return data || []; })),
        quiet(Promise.all([PK.api('admin', { action: 'logins_list' }), PK.api('admin', { action: 'admins_list' })])),
        quiet(PK.db.all(() => PK.sb.from('bills').select('client_id,total_amount,sale_date,whatsapp_message').gte('sale_date', gte).lt('sale_date', lt))),
        quiet(PK.sb.from('wallet_txns').select('client_id,amount,kind').in('kind', ['ai', 'speak']).gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString()).limit(20000).then(({ data, error }) => { if (error) throw error; return data || []; })),
      ]);
      if (suR.e) signupErr = /does not exist|schema cache|pk_signup/i.test(suR.e.message || '') ? 'Plan requests / sign-up leads ke liye Supabase mein supabase/v7-upgrade.sql chalaiye.' : (suR.e.message || String(suR.e));
      else signups = suR.v;
      setSignupBadge(signups.length);
      if (lgR.e) loginErr = lgR.e.message;
      else { const [r, a] = lgR.v; for (const l of r.logins) logins[String(l.client_id)] = l; staffCount = r.staff_count || {}; admins = a.admins || []; }
      if (bR.e) throw bR.e;
      const bills = bR.v;
      const today = PK.u.today();
      const stats = {};
      for (const c of clients) stats[c.id] = { b30: 0, s30: 0, bToday: 0, sToday: 0, msgs: new Set() };
      for (const b of bills) {
        const s = stats[b.client_id]; if (!s) continue;
        s.b30++; s.s30 += num(b.total_amount);
        s.msgs.add(`${b.sale_date}|${b.whatsapp_message || ''}`);
        if (PK.u.dayKey(b.sale_date) === today) { s.bToday++; s.sToday += num(b.total_amount); }
      }
      const tot = Object.values(stats).reduce((a, s) => ({ bToday: a.bToday + s.bToday, sToday: a.sToday + s.sToday }), { bToday: 0, sToday: 0 });
      // real AI + speaking usage from the wallet ledger (last 30 days)
      const ai = { msgs: 0, spent: 0, by: {}, spk: 0, spkSpent: 0 };
      for (const t of (txR.v || [])) {
        const b = (ai.by[t.client_id] = ai.by[t.client_id] || { msgs: 0, spent: 0, spk: 0, spkSpent: 0 });
        if (t.kind === 'speak') { ai.spk++; ai.spkSpent -= num(t.amount); b.spk++; b.spkSpent -= num(t.amount); }
        else { ai.msgs++; ai.spent -= num(t.amount); b.msgs++; b.spent -= num(t.amount); }
      }
      const plans = PK.plans ? PK.plans.list() : [];
      const planName = (id) => { const p = plans.find((x) => x.id === id); return p ? p.name : (id || '—'); };
      const showPlans = !!PK.state.showPlansLogin;
      const usersOf = (c) => (logins[String(c.id)] ? 1 : 0) + num(staffCount[c.id] || staffCount[String(c.id)] || 0);
      const active = clients.filter((c) => c.plan_status === 'Active').length;
      const due = clients.filter((c) => c.plan_status === 'Payment Due').length;
      const trial = clients.filter((c) => c.plan_status === 'Trial').length;
      const susp = clients.filter((c) => c.plan_status === 'Suspended').length;
      const paused = PK.planDays ? clients.filter((c) => PK.planDays.info(c).state === 'paused').length : 0, soon = PK.planDays ? clients.filter((c) => PK.planDays.info(c).state === 'soon').length : 0;
      const sc = PK.state.supportCard || {};
      const sp = PK.state.speak || { enabled: false, rate: 0.05, gst: 18, greeting: '' };
      const v8 = clients.length === 0 || clients[0].speak_enabled !== undefined;      // v8-upgrade.sql installed?
      const spFee = (c) => { const r = c && c.speak_rate !== null && c.speak_rate !== undefined && c.speak_rate !== '' ? num(c.speak_rate) : num(sp.rate); return Math.round(r * (1 + num(sp.gst) / 100) * 10000) / 10000; };
      const q = A.q.trim().toLowerCase();
      const list = clients.filter((c) => (A.plan === 'all' || c.plan_status === A.plan) && (!q || `${c.business_name} ${c.owner_name || ''}`.toLowerCase().includes(q)));
      if (!TABS.some((t) => t[0] === A.tab)) A.tab = 'main';
      const need8 = v8 ? '' : `<p class="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 mb-3">AI Speaking aur per-client AI switches ke liye Supabase → SQL Editor mein <code>supabase/v8-upgrade.sql</code> ek baar chalaiye.</p>`;

      const kpi = (l, v, s, tone = '') => `<div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-slate-500">${l}</div><div class="font-head font-extrabold leading-none mt-2 whitespace-nowrap ${tone}" style="font-size:clamp(24px,3.4vw,34px)">${v}</div><div class="text-xs text-slate-500 mt-1">${s}</div></div>`;

      /* ---------- 1. Main ---------- */
      const pMain = `
        <div id="ad-doctor-alert"></div>
        <div id="ad-approvals"></div>
        ${loginErr ? `<div class="${PK.cls.card} p-4 !border-amber-300 !bg-amber-50 text-sm text-amber-900 flex flex-wrap items-center gap-3"><div class="flex-1"><b>Server se logins load nahi hue:</b> ${esc(loginErr)}</div><button data-check class="${PK.cls.btnSm} bg-white border border-amber-300">Run server check</button></div>` : ''}
        ${sub('m-kpi', 'Summary', 'Clients, aaj ke bills aur sale', `<div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            ${kpi('Clients', nf(clients.length), `${nf(active)} Active (paid) · ${nf(trial)} Trial${due ? ` · ${nf(due)} Due` : ''}${susp ? ` · ${nf(susp)} Suspended` : ''}${paused ? ` · ${nf(paused)} paused (din khatam)` : ''}${soon ? ` · ${nf(soon)} jaldi khatam` : ''}`, 'text-emerald-700')}
            ${kpi('Bills Today', nf(tot.bToday), 'Sab clients milake')}
            ${kpi('Sale Today', rs(tot.sToday), 'Sab clients milake')}
            ${kpi('AI Usage (wallet)', rs(ai.spent + ai.spkSpent), `${nf(ai.msgs)} AI msg · ${nf(ai.spk)} spoken · 30 din`, 'text-amber-700')}</div>`)}
        ${sub('m-brand', 'Master Logo &amp; Name', 'Login page, header aur har dashboard ke corner mein', `<div class="flex flex-wrap items-center gap-4">
            <div id="ad-brand-logo" class="flex-none"></div>
            <div class="mr-auto"><div class="text-xs font-semibold text-slate-500">Aapka brand / Master logo</div><div class="font-head text-xl font-bold">${esc(PK.state.brand.brand_name || 'Bolta Sunta Khata')}</div></div>
            <button id="ad-brand" class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Change my logo / name</button>
            <button id="ad-brand-reset" class="${PK.cls.btn} bg-white border border-slate-300">Reset logo &amp; name</button></div>`)}
        ${sub('m-tools', 'Server Check · Themes · Password', 'Setup check, rang / font, apna password', `<div class="flex flex-wrap gap-2">
            <button id="ad-check" class="${PK.cls.btn} bg-white border border-slate-300 hover:bg-slate-50">Server check</button>
            <button data-go-appearance class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Themes &amp; fonts</button>
            <button id="btn-mypass" class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Change my password</button></div>`)}`;

      /* ---------- 2. Subscription Plans ---------- */
      const pPlans = `
        ${sub('p-vis', 'Login page par plans', 'Sign-In page ke "Sign Up" mein 3 plan cards', `<div class="flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-600">
            <span id="ad-showplans-l">Show Subscription Plans on Sign-In Page</span>${swBtn('ad-showplans', showPlans, 'Show Subscription Plans on Sign-In Page', 'aria-labelledby="ad-showplans-l"')}
            <span class="text-xs font-bold ${showPlans ? 'text-emerald-700' : 'text-slate-400'}">${showPlans ? 'ON' : 'OFF'}</span></div>`)}
        ${sub('p-cards', 'Essential · Elite · Exclusive', 'Naam, user slabs, rate / user / month, GST %, features', `<div class="flex justify-end mb-2"><button id="ad-plans" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit plans</button></div>
            <div class="grid sm:grid-cols-3 gap-2">${plans.map((p) => PK.plans.cardHTML(p, true)).join('')}</div>`)}`;

      /* ---------- 3. AI ---------- */
      const tdS = PK.cls.td;
      const pAi = `${need8}
        ${sub('a-fee', 'AI Fee — Gemini kharcha · client charge · kamai', 'Har AI call: exact tokens × official Gemini rate (sirf aap) · client deta hai token cost + service charge + GST · har client ke ON/OFF switches', '<div id="ad-aifee"></div>')}
        ${sub('a-chat', 'AI Chat &amp; Mic', 'Gemini samajhta hai · har message par client wallet se fee', `<div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
            ${kpi('AI messages', nf(ai.msgs), '30 din · chat + mic')}
            ${kpi('AI fee', rs(ai.spent), '30 din', 'text-amber-700')}
            ${kpi('Spoken replies', nf(ai.spk), '30 din')}
            ${kpi('Speaking fee', rs(ai.spkSpent), '30 din', 'text-amber-700')}</div>
            <p class="text-xs text-slate-500">Gemini key ka status: <button data-check class="underline font-semibold">Server check</button> · Client ka AI rate: "Add Fund" section · AI band karna ho to neeche "Har client" mein switch.</p>`)}
        ${sub('a-speak', 'AI Speaking (Voice Reply)', 'AI jawab Hindi mein bolkar sunata hai (browser ki free hi-IN awaaz) · har bole gaye jawab par fee + GST', `<div class="space-y-4">
            <div class="flex flex-wrap items-center gap-3 rounded-xl border ${sp.enabled ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'} p-3">
              <span class="font-semibold mr-auto" id="ad-speak-l">AI Speaking — sab clients ke liye (master)</span>${swBtn('ad-speak', sp.enabled, 'AI Speaking master switch', `aria-labelledby="ad-speak-l" ${v8 ? '' : 'disabled'}`)}
              <b class="text-sm ${sp.enabled ? 'text-emerald-700' : 'text-slate-500'}">${sp.enabled ? 'ON' : 'OFF'}</b></div>
            <form id="ad-speak-rate" class="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Default ₹ / spoken reply</span><input name="rate" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(num(sp.rate))}"></label>
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">GST %</span><input name="gst" type="number" min="0" max="28" step="0.01" class="${PK.cls.input}" value="${esc(num(sp.gst))}"></label>
              <div class="text-sm pb-3" data-fee>= <b>₹${spFee({})}</b> / jawab</div>
              <button class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" ${v8 ? '' : 'disabled'}>Save charge</button>
            </form>
            <form id="ad-voice" class="rounded-xl border border-slate-200 p-3 space-y-2">
              <div class="font-semibold">🗣️ AI ki awaaz</div>
              <div class="grid gap-2 sm:grid-cols-[1fr_auto_auto] items-end">
                <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Awaaz chuniye</span>
                  <select name="voice" class="${PK.cls.input}">${(PK.voice ? PK.voice.VOICES : [['device', 'Phone ki awaaz', 'free']]).map(([v, l, g]) => `<option value="${v}" ${String(sp.voice || 'device') === v ? 'selected' : ''}>${esc(l)}${g === 'free' ? ' — free' : ' — natural (Sarvam)'}</option>`).join('')}</select></label>
                <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Natural awaaz ₹ / jawab</span><input name="prate" type="number" min="0" step="0.01" class="${PK.cls.input} sm:w-32" value="${esc(num(sp.premiumRate ?? 0.10))}"></label>
                <div class="flex gap-2"><button type="button" data-voice-play class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 h-12">▶ Suniye</button><button class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark h-12" ${sp.v25 ? '' : 'disabled title="Pehle supabase/v25-upgrade.sql chalaiye"'}>Save</button></div>
              </div>
              <label class="flex items-start gap-2 text-sm text-slate-700"><input name="chargerep" type="checkbox" class="w-4 h-4 mt-0.5" ${sp.chargeRepeat !== false ? 'checked' : ''}>
                <span>Dohrayi hui awaaz par bhi fee lo <span class="text-xs text-slate-500">(jo jawab pehle ban chuka hai, woh dobara Sarvam se nahi banta — aapka kharcha ₹0, client ki fee wahi)</span></span></label>
              <p class="text-xs text-slate-500" data-voice-note></p>
            </form>
            <form id="ad-greet" class="space-y-2">
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Hindi login greeting <span class="font-normal">({name} = user ka naam, {shop} = dukaan)</span></span>
                <textarea name="g" rows="2" maxlength="200" class="${PK.cls.input} !h-auto py-2" placeholder="${esc(PK.voice ? PK.voice.DEFAULT_GREETING : '')}">${esc(sp.greeting || '')}</textarea></label>
              <div class="flex flex-wrap gap-2"><button type="button" data-greet-play class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">▶ Suniye</button><button class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark" ${v8 ? '' : 'disabled'}>Save greeting</button></div>
            </form>
            <p class="text-xs text-slate-500">Clients / staff chat bar ke 🔊 button se bolna band / chalu kar sakte hain (band = koi fee nahi). Wallet ₹0 hote hi bolna ruk jata hai. Login greeting free hai. Aapka (Super Admin) use free hai.</p></div>`)}
        ${sub('a-clients', 'Har client — AI &amp; Speaking', 'Per client ON / OFF aur apna speaking charge (khali = default)', clients.length ? `<div class="overflow-x-auto"><table class="w-full text-sm min-w-[640px]"><thead><tr class="border-b border-slate-200">
            <th class="${PK.cls.th}">Business</th><th class="${PK.cls.th}">AI chat &amp; mic</th><th class="${PK.cls.th}">AI Speaking</th><th class="${PK.cls.th}">₹ / spoken reply</th><th class="${PK.cls.th} text-right">Spoken (30d)</th><th></th></tr></thead>
            <tbody>${clients.map((c) => { const u = ai.by[String(c.id)] || { spk: 0, spkSpent: 0 }; return `<tr class="border-b border-slate-100">
              <td class="${tdS}"><div class="flex items-center gap-2">${PK.logoHTML(c, 32)}<span class="font-semibold">${esc(c.business_name)}</span></div></td>
              <td class="${tdS}">${swBtn('', c.ai_enabled !== false, `AI chat ${c.business_name}`, `data-cai="${esc(c.id)}" ${v8 ? '' : 'disabled'}`)}</td>
              <td class="${tdS}">${swBtn('', c.speak_enabled !== false, `AI Speaking ${c.business_name}`, `data-cspk="${esc(c.id)}" ${v8 ? '' : 'disabled'}`)}</td>
              <td class="${tdS}"><div class="flex items-center gap-1.5"><input data-csr="${esc(c.id)}" type="number" min="0" step="0.01" class="w-24 h-9 px-2 rounded-lg border border-slate-300" placeholder="${esc(num(sp.rate))}" value="${c.speak_rate === null || c.speak_rate === undefined ? '' : esc(num(c.speak_rate))}" aria-label="Speaking charge ${esc(c.business_name)}"><span class="text-[11px] text-slate-500 whitespace-nowrap">= ₹${spFee(c)}</span></div></td>
              <td class="${tdS} text-right whitespace-nowrap">${nf(u.spk)} · ${rs(u.spkSpent)}</td>
              <td class="${tdS} text-right"><button data-csr-save="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200" ${v8 ? '' : 'disabled'}>Save</button></td></tr>`; }).join('')}</tbody></table></div>` : '<p class="text-sm text-slate-500">Abhi koi client nahi.</p>')}`;

      /* ---------- 5. Customer Support Card ---------- */
      const pSupport = `
        ${sub('s-details', 'Details &amp; switches', 'WhatsApp, phone, email, quote · portal / Sign-In page', `<div class="flex flex-wrap items-center gap-4" id="ad-support">
            <div class="mr-auto min-w-0 text-sm space-y-1">
              <div>Portal (clients + staff): ${sc.enabled ? '<b class="text-emerald-700">ON</b>' : '<b class="text-slate-500">OFF</b>'} · Sign-In page: ${sc.enabled && sc.onLogin ? '<b class="text-emerald-700">ON</b>' : '<b class="text-slate-500">OFF</b>'}</div>
              <div class="text-slate-600 break-words">${sc.whatsapp || sc.phone || sc.email ? esc([sc.whatsapp && `WhatsApp ${sc.whatsapp}`, sc.phone && `Call ${sc.phone}`, sc.email].filter(Boolean).join(' · ')) : 'Abhi WhatsApp / phone / email set nahi'}</div></div>
            <button id="ad-support-preview" class="${PK.cls.btnSm} bg-white border border-slate-300" ${sc.whatsapp || sc.phone || sc.email ? '' : 'disabled'}>Preview pop-up</button>
            <button id="ad-support-edit" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">Edit support details</button></div>`)}
        ${sub('s-preview', 'Live preview', 'Clients ko aisa dikhega', `<div class="max-w-md rounded-2xl border border-slate-200 overflow-hidden">${PK.support ? PK.support.cardHTML(sc) : ''}</div>`)}`;

      /* ---------- 6. Sign Up Leads ---------- */
      const pLeads = sub('l-new', `New Plan Requests / Sign-Up Leads ${signups.length ? `<span class="ml-1 inline-grid place-items-center min-w-[28px] h-7 px-2 rounded-full bg-red-600 text-white text-sm align-middle">${nf(signups.length)}</span>` : ''}`, 'Sign-In page ke plan cards aur "Sign Up" se aaye visitors',
        `<div id="ad-signups">${signupErr ? `<p class="text-sm text-amber-800 bg-amber-50 rounded-lg px-3 py-2">${esc(signupErr)}</p>` : !signups.length ? '<p class="text-sm text-slate-500 py-3">Abhi koi nayi request nahi.</p>' : `<div class="grid md:grid-cols-2 xl:grid-cols-3 gap-3">${signups.map((r) => {
          const msg = encodeURIComponent(`Namaste ${r.full_name} ji, ${(PK.state.brand && PK.state.brand.brand_name) || 'Pree Bolta Sunta Khata'} mein sign-up ke liye dhanyavaad! Aapka ${planName(r.plan_interest)} plan activate karne ke liye baat karte hain.`);
          return `<article class="rounded-2xl border border-slate-200 p-3 space-y-2">
            <div class="flex items-start gap-3">${PK.logoHTML({ business_name: r.business_name || r.full_name }, 40)}<div class="min-w-0 flex-1"><div class="font-bold truncate">${esc(r.business_name || '—')}</div><div class="text-sm text-slate-600">${esc(r.full_name)}</div></div>${PK.badge('blue', esc(planName(r.plan_interest)))}</div>
            <div class="text-sm space-y-0.5"><div class="text-xs text-slate-500">Selected plan: <b class="text-ink">${esc(planName(r.plan_interest))}</b></div>
              <div class="break-all">✉️ ${esc(r.email)} ${r.email_verified_at ? '<span class="text-[11px] font-bold text-emerald-700">✓ email verified</span>' : '<span class="text-[11px] font-bold text-amber-700">email not verified</span>'}</div><div>📱 +91 ${esc(r.phone)}</div><div class="text-xs text-slate-500">${esc(PK.u.fmtDate(r.created_at))}</div></div>
            <div class="flex flex-wrap gap-1.5">
              <button data-su-ok="${esc(r.id)}" class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark">Approve &amp; Create Client</button>
              <a href="tel:+91${esc(r.phone)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 inline-flex items-center">📞 Call</a>
              <a href="https://wa.me/91${esc(r.phone)}?text=${msg}" target="_blank" rel="noopener" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hover:bg-emerald-100 inline-flex items-center">WhatsApp</a>
              <button data-su-del="${esc(r.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Reject / Delete</button></div>
          </article>`; }).join('')}</div>`}</div>`);

      /* ---------- 7. Client Management ---------- */
      const pClients = sub('c-list', 'Clients', 'Search, plan status, GST, logins, staff, wallet, AI &amp; Speaking, Login as Client', `
        <div class="flex flex-wrap items-center gap-2 mb-3">
          <input id="ad-q" class="${PK.cls.input} !h-10 max-w-[220px]" placeholder="Search business / owner" value="${esc(A.q)}">
          <select id="ad-plan" class="h-10 border border-slate-300 rounded-lg px-2 bg-white"><option value="all">All plans</option>${PK.C.PLANS.map((p) => `<option>${esc(p)}</option>`).join('')}</select>
          <button id="ad-add" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark ml-auto">+ Add Client</button>
        </div>
        <div class="pk-clist">
        ${list.length ? `<div class="space-y-3">${list.map((c) => { const s = stats[c.id] || { b30: 0, bToday: 0, sToday: 0 }; const qt = PK.plans.quote(c, usersOf(c)); const aiC = ai.by[String(c.id)] || { msgs: 0 };
            const cell = (label, body, extra = '') => `<div class="min-w-0 ${extra}"><div class="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-1">${label}</div>${body}</div>`;
            return `
            <article class="pk-crow border border-slate-200 rounded-2xl p-3 sm:p-4 bg-white">
              <div class="flex flex-wrap items-center gap-3">
                <div class="flex items-center gap-3 min-w-0 flex-1 basis-full sm:basis-56">${PK.logoHTML(c, 40)}<div class="min-w-0"><div class="font-semibold truncate">${esc(c.business_name)}</div><div class="text-xs text-slate-500 truncate">${esc(c.owner_name || '—')}</div></div></div>
                <div class="flex flex-wrap gap-2 ml-auto">
                  <button data-viewas="${esc(c.id)}" class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark whitespace-nowrap">Login as Client</button>
                  <button data-edit="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>
                  <button data-creset="${esc(c.id)}" class="${PK.cls.btnSm} bg-amber-50 text-amber-800 hover:bg-amber-100" title="Bills, payments, purchases saaf — pehle 72 ghante ka backup">Reset data</button>
                  <button data-cbackups="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200" title="Is client ke backup (72 ghante) — wapas lagao / download">Backups</button>
                  <button data-cdel="${esc(c.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>
                </div>
              </div>
              <div class="mt-3 pt-3 border-t border-slate-100 grid gap-x-4 gap-y-3 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-8 text-sm">
                ${cell('Plan Status', `<select data-plan="${esc(c.id)}" class="h-9 w-full max-w-[160px] border border-slate-300 rounded-lg px-2 bg-white text-sm">${PK.C.PLANS.concat(PK.C.PLANS.includes(c.plan_status) || !c.plan_status ? [] : [c.plan_status]).map((p) => `<option ${p === c.plan_status ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select><div class="mt-1">${PK.planBadge(c.plan_status)}</div>${PK.planDays ? PK.planDays.cellHTML(c) : ''}`)}
                ${cell('GST', `<div class="flex items-center gap-2"><button data-gst="${esc(c.id)}" role="switch" aria-checked="${!!c.gst_enabled}" class="w-14 h-8 rounded-full relative flex-none ${c.gst_enabled ? 'bg-wa' : 'bg-slate-300'}" aria-label="GST for ${esc(c.business_name)}"><span class="absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${c.gst_enabled ? 'left-7' : 'left-1'}"></span></button><span class="text-xs text-slate-500">${c.gst_enabled ? 'ON' : 'OFF'}</span></div>`)}
                ${cell('AI / Speak', `<div class="flex flex-col gap-1.5 text-[11px] text-slate-500"><span class="flex items-center gap-1.5">${swBtn('', c.ai_enabled !== false, `AI chat ${c.business_name}`, `data-cai="${esc(c.id)}" ${v8 ? '' : 'disabled'}`)}AI</span><span class="flex items-center gap-1.5">${swBtn('', c.speak_enabled !== false, `AI Speaking ${c.business_name}`, `data-cspk="${esc(c.id)}" ${v8 ? '' : 'disabled'}`)}Speak</span></div>`)}
                ${cell('Owner Login', (() => { const l = logins[String(c.id)]; return l
                  ? `<div class="font-mono text-sm truncate">${esc(l.login_id)}</div><div class="flex flex-wrap items-center gap-1.5 mt-1">${l.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}<button data-login="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Manage</button></div>`
                  : `<button data-login="${esc(c.id)}" ${loginErr ? 'disabled' : ''} class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">+ Create login</button>`; })())}
                ${cell('Staff', `<button data-staff="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 whitespace-nowrap">${nf(staffCount[c.id] || staffCount[String(c.id)] || 0)} staff</button>`)}
                ${cell('Plan', qt ? `<div class="font-semibold">${esc(qt.plan.name)}${c.plan_tier ? '' : ' <span class="text-[10px] text-slate-400">auto</span>'}</div><div class="text-xs text-slate-500">${nf(qt.users)} user · ${rs(qt.total)}/mo</div>` : '—')}
                ${cell('Wallet', `<button data-wallet="${esc(c.id)}" class="font-bold ${num(c.wallet_balance) < PK.plans.aiFee(c) * 20 ? 'text-red-600' : 'text-emerald-700'} hover:underline">${rs(c.wallet_balance)}</button><div class="text-[11px] text-slate-500">${nf(aiC.msgs)} AI msg · ₹${PK.plans.aiFee(c)}/msg</div>`)}
                ${cell('Bills · Today', `<div><b>${nf(s.b30)}</b> <span class="text-xs text-slate-500">in 30 din</span></div><div class="text-xs text-slate-500">Aaj ${nf(s.bToday)} · ${rs(s.sToday)}</div>`)}
              </div>
            </article>`; }).join('')}</div>`
        : `<p class="text-slate-500 py-10 text-center">${clients.length ? 'Is filter mein koi client nahi.' : 'Abhi koi client nahi — "+ Add Client" dabaiye.'}</p>`}
        </div>`);

      /* ---------- 9. Admin Accounts ---------- */
      const pAdmins = `
        ${sub('d-ids', 'Super Admin IDs', 'Admin login IDs aur passwords', `<div class="flex justify-end mb-2"><button id="ad-newadmin" ${loginErr ? 'disabled' : ''} class="${PK.cls.btn} bg-ink text-white">+ Add Admin</button></div>
          ${admins.length ? `<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Naam</th><th class="${PK.cls.th}">Admin ID</th><th class="${PK.cls.th}">Status</th><th></th></tr></thead>
            <tbody>${admins.map((a) => `<tr class="border-b border-slate-100">
              <td class="${PK.cls.td} font-semibold">${esc(a.display_name || '—')} ${a.self ? PK.badge('blue', 'You') : ''}</td>
              <td class="${PK.cls.td} font-mono">${esc(a.login_id)}</td>
              <td class="${PK.cls.td}">${a.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}</td>
              <td class="${PK.cls.td} text-right"><button data-admin="${esc(a.user_id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">${a.self ? 'Edit my ID / password' : 'Manage'}</button></td></tr>`).join('')}</tbody></table></div>`
          : `<p class="text-sm text-slate-500">${loginErr ? 'Admin list load nahi hui.' : 'Koi admin nahi mila.'}</p>`}`)}
        ${sub('d-sec', '2-Step · Protected emails · Active devices · Security log', 'Sab logins, permissions aur devices', '<div id="ad-access" class="text-slate-400 py-6 text-center">Loading…</div>')}`;

      const panels = {
        main: pMain, plans: pPlans, ai: pAi,
        fund: sub('f-wallet', 'Client wallets', 'Add funds, deduct / adjust, AI rate, speaking charge, ledger', '<div id="ad-fund" class="text-slate-400 py-6 text-center">Loading…</div>'),
        push: PK.adminPush ? '<div id="ad-push"></div>' : `<div class="${PK.cls.card} p-5 text-sm">admin-push.js load nahi hua — page refresh kariye.</div>`,
        support: pSupport, aikeys: PK.aiSetup ? '<div id="ad-aikeys"></div>' : `<div class="${PK.cls.card} p-5 text-sm">ai-setup.js load nahi hua — page refresh kariye.</div>`, passwords: PK.pwManager ? '<div id="ad-passwords"></div>' : `<div class="${PK.cls.card} p-5 text-sm">pw-manager.js load nahi hua — page refresh kariye.</div>`, leads: pLeads, clients: pClients,
        ewb: '<section id="ad-ewb" class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5"></section>',
        admins: pAdmins,
        doctor: PK.doctor ? '<div id="ad-doctor"></div>' : `<div class="${PK.cls.card} p-5 text-sm">doctor.js load nahi hua — index.html aur doctor.js (v9) upload karke page refresh kariye.</div>`,
      };
      root.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl sm:text-4xl font-extrabold leading-none">Pree Admin</h1><p class="text-sm text-slate-500 mt-1">Super Admin Portal · sab clients ek jagah</p></div>
          </div>
          <div class="pk-adtabs flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 lg:flex-wrap lg:overflow-visible snap-x" role="tablist" aria-label="Super Admin sections">
            ${TABS.map(([id, label, icon], i) => `<button type="button" role="tab" id="adt-${id}" data-tab="${id}" aria-controls="adp-${id}" aria-selected="${A.tab === id}" tabindex="${A.tab === id ? 0 : -1}"
              class="snap-start flex-none inline-flex items-center gap-2 rounded-xl border px-3 min-h-[44px] text-sm font-semibold whitespace-nowrap transition ${A.tab === id ? 'bg-wa text-white border-wa shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}">
              <span class="text-[11px] font-bold opacity-60">${i + 1}</span>${icon}<span>${label}</span>${id === 'leads' && signups.length ? `<span data-tab-badge class="min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs grid place-items-center">${nf(signups.length)}</span>` : ''}${id === 'main' ? '<span data-appr-badge class="hidden min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs grid place-items-center"></span>' : ''}</button>`).join('')}
          </div>
          ${TABS.map(([id, label]) => `<section role="tabpanel" id="adp-${id}" aria-labelledby="adt-${id}" class="space-y-3 ${A.tab === id ? '' : 'hidden'}"><h2 class="sr-only">${label}</h2>${panels[id]}</section>`).join('')}
        </div>`;

      const $ = (s) => root.querySelector(s);
      const loaded = new Set();
      const loadLazy = (id) => {
        if (loaded.has(id)) return; loaded.add(id);
        if (id === 'fund') { const box = $('#ad-fund'); const again = () => walletInto(box, again, true); again(); }
        if (id === 'ewb') ewbConfigSection($('#ad-ewb'));
        if (id === 'admins' && PK.views.access) { const box = $('#ad-access'); PK.views.access.render(box, { embed: true }); }
        if (id === 'doctor' && PK.doctor) PK.doctor.mount($('#ad-doctor'));
        if (id === 'ai' && PK.aiFee) PK.aiFee.admin($('#ad-aifee'));
        if (id === 'passwords' && PK.pwManager) PK.pwManager.mount($('#ad-passwords'));
        if (id === 'aikeys' && PK.aiSetup) PK.aiSetup.mount($('#ad-aikeys'));
        if (id === 'push' && PK.adminPush) PK.adminPush.mount($('#ad-push'));
      };
      const openTab = (id, focus = false) => {
        A.tab = id; try { sessionStorage.setItem('pk-ad-tab', id); } catch (e) { /* ignore */ }
        root.querySelectorAll('[data-tab]').forEach((b) => {
          const on = b.dataset.tab === id;
          b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
          b.className = b.className.replace(/bg-wa text-white border-wa shadow-sm|bg-white text-slate-700 border-slate-200 hover:bg-slate-50/, on ? 'bg-wa text-white border-wa shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50');
          if (on && focus) b.focus();
          if (on && b.scrollIntoView) try { b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* ignore */ }
        });
        root.querySelectorAll('[role=tabpanel]').forEach((p) => p.classList.toggle('hidden', p.id !== `adp-${id}`));
        loadLazy(id);
      };
      root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => openTab(b.dataset.tab)));
      $('[role=tablist]').addEventListener('keydown', (e) => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const ids = TABS.map((t) => t[0]), i = ids.indexOf(A.tab);
        const n = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
        openTab(ids[n], true);
      });
      root.querySelectorAll('details[data-sub]').forEach((d) => d.addEventListener('toggle', () => { if (d.open) A.closed.delete(d.dataset.sub); else A.closed.add(d.dataset.sub); }));
      loadLazy(A.tab);
      // v11: staff approval requests (Main tab + red badges) — loaded for every tab so the count is always right
      if (PK.staffApprovals) PK.staffApprovals($('#ad-approvals'), (n) => {
        setSignupBadge(n, 'staff');
        const tb = root.querySelector('[data-appr-badge]'); if (tb) { tb.textContent = n > 99 ? '99+' : String(n); tb.classList.toggle('hidden', !n); }
      });
      if (PK.doctor) { PK.doctor.setBadge(); if (A.tab !== 'doctor') PK.doctor.quick(); }     // v9: background health check → red badge + alert

      $('#ad-plan').value = A.plan;
      $('#ad-plan').onchange = (e) => { A.plan = e.target.value; PK.show('admin'); };
      $('#ad-q').oninput = PK.u.debounce((e) => { A.q = e.target.value; PK.show('admin'); }, 400);
      $('#ad-add').onclick = () => clientForm(null);
      root.querySelectorAll('[data-plan]').forEach((s) => (s.onchange = () => setPlan(s.dataset.plan, s.value)));
      root.querySelectorAll('[data-pdays]').forEach((b) => (b.onclick = () => PK.planDays.form(find(b.dataset.pdays), () => PK.show('admin'))));
      root.querySelectorAll('[data-gst]').forEach((b) => (b.onclick = () => PK.toggleGst(b.dataset.gst)));
      root.querySelectorAll('[data-wallet]').forEach((b) => (b.onclick = () => PK.walletAdjust(find(b.dataset.wallet), () => PK.show('admin'))));
      $('#ad-plans').onclick = () => plansEditor();
      $('#ad-support-edit').onclick = () => supportEditor();
      $('#ad-support-preview').onclick = () => PK.support && PK.support.open();
      const saveSettings = async (patch, okMsg) => {
        const rows = await PK.db.run(PK.sb.from('app_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1).select('id')).catch((e) => { PK.toast(/speak_|show_plans_login|schema cache/.test(e.message) ? 'Pehle Supabase mein supabase/v8-upgrade.sql chalaiye' : e.message, 'error'); return null; });
        if (!rows) return false;
        if (!rows.length) { PK.toast('Save blocked — Super Admin login / SQL update check kariye', 'error'); return false; }
        if (okMsg) PK.toast(okMsg);
        return true;
      };
      $('#ad-showplans').onclick = async () => {
        const next = !PK.state.showPlansLogin;
        if (!(await saveSettings({ show_plans_login: next }, next ? 'Plans ab Sign-In page par dikhenge' : 'Plans Sign-In page se hata diye'))) return;
        PK.state.showPlansLogin = next; PK.show('admin');
      };
      // AI Speaking
      $('#ad-speak').onclick = async () => {
        const next = !sp.enabled;
        if (!(await saveSettings({ speak_enabled: next }, next ? 'AI Speaking ON — clients ke chat mein 🔊 button aa jayega' : 'AI Speaking OFF'))) return;
        PK.state.speak = { ...sp, enabled: next }; PK.emit('voice:changed'); PK.show('admin');
      };
      const rf = $('#ad-speak-rate');
      rf.addEventListener('input', () => { rf.querySelector('[data-fee]').innerHTML = `= <b>₹${Math.round(num(rf.elements.rate.value) * (1 + num(rf.elements.gst.value) / 100) * 10000) / 10000}</b> / jawab`; });
      rf.onsubmit = async (e) => {
        e.preventDefault();
        const rate = Math.max(0, num(rf.elements.rate.value)), gst = Math.min(28, Math.max(0, num(rf.elements.gst.value)));
        if (!(await saveSettings({ speak_rate: rate, speak_gst: gst }, 'Speaking charge save ho gaya'))) return;
        PK.state.speak = { ...sp, rate, gst }; PK.show('admin');
      };
      const vf = $('#ad-voice');
      const vNote = () => {
        const v = vf.elements.voice.value, pr = Math.max(0, num(vf.elements.prate.value)), g = num(sp.gst);
        vf.querySelector('[data-voice-note]').innerHTML = v === 'device'
          ? 'Phone / computer ki apni awaaz — <b>koi extra kharcha nahi</b>. Har phone par awaaz alag ho sakti hai (zyada-tar phone par mahila awaaz).'
          : `Sarvam ki natural Indian awaaz — sab phones par ek jaisi. <b>Aapka kharcha</b> ≈ ₹0.002 per akshar (Bulbul v4 Flash). Ek jawab mein <b>${Math.max(30, Math.floor(0.8 * (pr > 0 ? pr : 0.1) / 0.002))} akshar</b> tak bola jata hai (poore vakya, kharcha fee ke 80% se kam — kabhi ghata nahi); bahut lamba ek vakya = 2 jawab ki fee. <b>Client se</b> ₹${Math.round(pr * (1 + g / 100) * 10000) / 10000} / jawab (GST ke saath). Sarvam key AI Setup keys mein honi chahiye — na ho to phone ki awaaz chalegi.`;
      };
      vf.addEventListener('input', vNote); vf.addEventListener('change', vNote); vNote();
      vf.querySelector('[data-voice-play]').onclick = () => PK.voice && PK.voice.preview('Namaste! Ramesh ji ka bill ban gaya hai. Kul teen hazaar do sau rupaye. Save kar doon?', vf.elements.voice.value);
      vf.onsubmit = async (e) => {
        e.preventDefault();
        const voice = vf.elements.voice.value, premiumRate = Math.max(0, num(vf.elements.prate.value)), chargeRepeat = !!vf.elements.chargerep.checked;
        if (!(await saveSettings({ speak_voice: voice, speak_premium_rate: premiumRate, ...(sp.v71 ? { speak_charge_repeat: chargeRepeat } : {}) }, 'Awaaz save ho gayi — sab clients par lagegi'))) return;
        PK.state.speak = { ...sp, voice, premiumRate, chargeRepeat }; PK.emit('voice:changed'); PK.show('admin');
      };
      const gf = $('#ad-greet');
      gf.querySelector('[data-greet-play]').onclick = () => PK.voice && PK.voice.preview(PK.voice.greetingText(gf.elements.g.value.trim() || PK.voice.DEFAULT_GREETING).replace(/^Namaste\s*!/, 'Namaste Preetam!'));
      gf.onsubmit = async (e) => {
        e.preventDefault();
        const g = gf.elements.g.value.trim().slice(0, 200);
        if (!(await saveSettings({ speak_greeting: g || null }, 'Greeting save ho gayi'))) return;
        PK.state.speak = { ...sp, greeting: g };
      };
      // per client: AI chat & mic · AI Speaking · own speaking charge
      root.querySelectorAll('[data-cai]').forEach((b) => (b.onclick = async () => { const c = find(b.dataset.cai); try { await updateClient(c.id, { ai_enabled: c.ai_enabled === false }, `${c.business_name}: AI chat & mic ${c.ai_enabled === false ? 'ON' : 'OFF'}`); } catch (e) { /* toast shown */ } PK.show('admin'); }));
      root.querySelectorAll('[data-cspk]').forEach((b) => (b.onclick = async () => { const c = find(b.dataset.cspk); try { await updateClient(c.id, { speak_enabled: c.speak_enabled === false }, `${c.business_name}: AI Speaking ${c.speak_enabled === false ? 'ON' : 'OFF'}`); } catch (e) { /* toast shown */ } PK.show('admin'); }));
      root.querySelectorAll('[data-csr-save]').forEach((b) => (b.onclick = async () => {
        const c = find(b.dataset.csrSave), v = root.querySelector(`[data-csr="${b.dataset.csrSave}"]`).value.trim();
        try { await updateClient(c.id, { speak_rate: v === '' ? null : Math.max(0, num(v)) }, `${c.business_name}: speaking charge ${v === '' ? 'default' : `₹${num(v)}`}`); } catch (e) { /* toast shown */ }
        PK.show('admin');
      }));
      const suFind = (id) => signups.find((x) => x.id === id);
      root.querySelectorAll('[data-su-ok]').forEach((b) => (b.onclick = () => {
        const r = suFind(b.dataset.suOk); if (!r) return;
        clientForm(null, { business_name: r.business_name || r.full_name, owner_name: r.full_name, plan_tier: plans.some((p) => p.id === r.plan_interest) ? r.plan_interest : '' }, async (res) => {
          await PK.sb.from('pk_signup_requests').update({ status: 'approved', client_id: res && res.client ? String(res.client.id) : null, handled_by: PK.myName(), handled_at: new Date().toISOString() }).eq('id', r.id);
        });
      }));
      root.querySelectorAll('[data-su-del]').forEach((b) => (b.onclick = async () => {
        const r = suFind(b.dataset.suDel); if (!r) return;
        if (!(await PK.confirm({ title: 'Request reject / delete karein?', html: `<b>${esc(r.business_name || '')}</b> · ${esc(r.full_name)}<br>${esc(r.email)} · +91 ${esc(r.phone)}`, okLabel: 'Delete' }))) return;
        const { error } = await PK.sb.from('pk_signup_requests').delete().eq('id', r.id);
        if (error) return PK.toast(error.message, 'error');
        PK.toast('Request delete ho gayi'); PK.show('admin');
      }));
      root.querySelectorAll('[data-login]').forEach((b) => (b.onclick = () => loginManager(find(b.dataset.login), logins[b.dataset.login])));
      $('#ad-brand-logo').innerHTML = PK.brandLogoHTML({ height: 72, maxWidth: 240, frame: true });
      $('#ad-brand').onclick = brandManager;
      $('[data-go-appearance]').onclick = () => PK.show('appearance');
      $('#ad-brand-reset').onclick = async () => {
        if (!(await PK.confirm({ title: 'Reset brand?', html: 'Logo wapas official "Pree Bolta Sunta Khata" master logo ho jayega aur naam "Bolta Sunta Khata".', okLabel: 'Reset', danger: false }))) return;
        const rows = await PK.db.run(PK.sb.from('app_settings').update({ logo_url: null, brand_name: 'Bolta Sunta Khata', updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
        if (!rows.length) return PK.toast('Reset blocked — run supabase/setup.sql', 'error');
        PK.state.brand = { brand_name: 'Bolta Sunta Khata', logo_url: null }; PK.renderChrome(); PK.toast('Brand reset ho gaya'); PK.show('admin');
      };
      $('#ad-newadmin').onclick = adminCreate;
      root.querySelectorAll('[data-admin]').forEach((b) => (b.onclick = () => adminManage(admins.find((a) => a.user_id === b.dataset.admin), admins.length)));
      root.querySelectorAll('[data-staff]').forEach((b) => (b.onclick = () => PK.loginAsClient(b.dataset.staff, 'staff')));
      root.querySelectorAll('[data-cdel]').forEach((b) => (b.onclick = () => deleteClient(find(b.dataset.cdel), logins[b.dataset.cdel], staffCount[b.dataset.cdel] || 0)));
      root.querySelectorAll('[data-creset]').forEach((b) => (b.onclick = () => resetClient(find(b.dataset.creset))));
      root.querySelectorAll('[data-cbackups]').forEach((b) => (b.onclick = () => backupsOf(find(b.dataset.cbackups))));
      $('#ad-check').onclick = PK.serverCheck;
      root.querySelectorAll('[data-check]').forEach((b) => (b.onclick = PK.serverCheck));
      root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => clientForm(find(b.dataset.edit))));
      root.querySelectorAll('[data-viewas]').forEach((b) => (b.onclick = () => PK.loginAsClient(b.dataset.viewas, 'bot')));
    },
  });

  const find = (id) => PK.state.clients.find((c) => String(c.id) === String(id));

  async function updateClient(id, patch, okMsg) {
    const rows = await PK.db.run(PK.sb.from('clients').update(patch).eq('id', id).select('id'));
    if (!rows.length) { PK.toast('Update blocked — check RLS UPDATE policy on clients', 'error'); throw new Error('blocked'); }
    PK.updateClientLocal(id, patch);
    if (okMsg) PK.toast(okMsg);
  }

  async function setPlan(id, plan) {
    try { await updateClient(id, { plan_status: plan }, `${find(id).business_name}: plan → ${plan}`); } catch (e) {}
    PK.show('admin');
  }


  /* =====================================================================
     v6 · WALLET (Super Admin only) — balances, add / deduct, AI rate per client, history
     ===================================================================== */
  const W = { q: '' };
  PK.register('wallet', {
    adminOnly: true,
    async render(root) {
      if (!PK.isAdmin()) { root.innerHTML = ''; return; }
      await ensureBranding();
      if (!PK.plans) return staleCard(root);
      return walletInto(root, () => PK.show('wallet'));
    },
  });
  /** Wallet page — also shown inside Super Admin → "Add Fund" (embed = no page title) */
  async function walletInto(root, again, embed = false) {
    {
      await PK.loadClients();
      const clients = PK.state.clients;
      if (clients.length && clients[0].wallet_balance === undefined) {
        root.innerHTML = `<div class="${PK.cls.card} p-6 max-w-xl"><h2 class="font-head text-2xl font-bold mb-2">Wallet ke liye database update chahiye</h2><p class="text-slate-600">Supabase → SQL Editor mein <code>supabase/v6-upgrade.sql</code> ek baar chalaiye, phir yeh page refresh kariye.</p></div>`;
        return;
      }
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      let tx = []; try { tx = await PK.db.all(() => PK.sb.from('wallet_txns').select('client_id,amount,kind').gte('created_at', since)); } catch (e) { tx = []; }
      const by = {};
      for (const t of tx) { const b = (by[t.client_id] = by[t.client_id] || { msgs: 0, spent: 0, added: 0, spk: 0 }); if (t.kind === 'ai' || t.kind === 'speak') { if (t.kind === 'ai') b.msgs++; else b.spk++; b.spent -= num(t.amount); } else if (num(t.amount) > 0) b.added += num(t.amount); }
      const sp = PK.state.speak || { rate: 0.05, gst: 18 };
      const spFee = (c) => { const r = c.speak_rate !== null && c.speak_rate !== undefined && c.speak_rate !== '' ? num(c.speak_rate) : num(sp.rate); return Math.round(r * (1 + num(sp.gst) / 100) * 10000) / 10000; };
      const sum = (f) => Object.values(by).reduce((a, b) => a + b[f], 0);
      const total = clients.reduce((a, c) => a + num(c.wallet_balance), 0);
      const low = clients.filter((c) => num(c.wallet_balance) < PK.plans.aiFee(c) * 20);
      const q = W.q.trim().toLowerCase();
      const list = clients.filter((c) => !q || c.business_name.toLowerCase().includes(q));
      const kpi = (l, v, sub, tone = '') => `<div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-slate-500">${l}</div><div class="font-head font-extrabold text-3xl mt-2 ${tone}">${v}</div><div class="text-xs text-slate-500 mt-1">${sub}</div></div>`;
      root.innerHTML = `<div class="space-y-5">
        ${embed ? '<p class="text-sm text-slate-500">Har AI message (chat ya mic) aur har bola gaya jawab (AI Speaking) par client ke wallet se fee kat-ti hai (rate + GST). Aapka apna use free hai.</p>' : '<div><h1 class="font-head text-3xl sm:text-4xl font-extrabold leading-none">Wallet</h1><p class="text-sm text-slate-500 mt-1">Sirf Super Admin · har AI message (chat ya mic) aur har bola gaya jawab (AI Speaking) par client ke wallet se fee kat-ti hai (rate + GST). Aapka apna use free hai.</p></div>'}
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          ${kpi('Total balance', rs(total), `${nf(clients.length)} clients`, 'text-emerald-700')}
          ${kpi('AI used (30 din)', rs(sum('spent')), `${nf(sum('msgs'))} AI messages`, 'text-amber-700')}
          ${kpi('Added (30 din)', rs(sum('added')), 'Recharge')}
          ${kpi('Low balance', nf(low.length), '20 message se kam bacha', low.length ? 'text-red-600' : '')}
        </div>
        <section class="${PK.cls.card} p-3 sm:p-5">
          <div class="flex flex-wrap items-center gap-2 mb-3"><h2 class="font-head text-xl font-bold mr-auto">Client wallets</h2><input id="wl-q" class="${PK.cls.input} !h-10 max-w-[240px]" placeholder="Search business" value="${esc(W.q)}"></div>
          <div class="overflow-x-auto">${list.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">
            <th class="${PK.cls.th}">Business</th><th class="${PK.cls.th} text-right">Balance</th><th class="${PK.cls.th} text-right">AI rate</th><th class="${PK.cls.th} text-right">Speaking</th><th class="${PK.cls.th} text-right">Messages left</th><th class="${PK.cls.th} text-right">AI msgs · spoken (30d)</th><th class="${PK.cls.th} text-right">Used (30d)</th><th></th></tr></thead>
            <tbody>${list.map((c) => { const b = by[String(c.id)] || { msgs: 0, spent: 0, spk: 0 }; const fee = PK.plans.aiFee(c); const left = fee > 0 ? Math.floor(num(c.wallet_balance) / fee) : '∞'; return `<tr class="border-b border-slate-100">
              <td class="${PK.cls.td}"><div class="flex items-center gap-3">${PK.logoHTML(c, 36)}<div class="font-semibold">${esc(c.business_name)}</div></div></td>
              <td class="${PK.cls.td} text-right font-bold whitespace-nowrap ${num(c.wallet_balance) < fee * 20 ? 'text-red-600' : 'text-emerald-700'}">${rs(c.wallet_balance)}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${(() => { const p = PK.plans.aiParts(c); if (p.fixed) return `Command ₹${esc(r4(p.service))} · Voice ₹${esc(r4(p.voice))} + ${esc(p.gst)}%<div class="text-[11px] text-slate-500">Fixed rate · ₹${fee}/command GST ke saath</div>`; return p.tokens ? (p.total ? `Tokens (~₹${esc(r4(p.gemini))}) + ₹${esc(r4(p.service))} + ${esc(p.gst)}%<div class="text-[11px] text-slate-500">≈ ₹${fee}/msg (average) · AI Fee tab mein exact</div>` : '<span class="text-xs text-slate-400">AI chat free</span>') : `₹${esc(r4(p.gemini))} + ₹${esc(r4(p.service))} + ${esc(p.gst)}%<div class="text-[11px] text-slate-500">Gemini + service + GST = ₹${fee}/msg</div>`; })()}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${c.speak_enabled === false ? '<span class="text-xs text-slate-400">OFF</span>' : `₹${spFee(c)}<div class="text-[11px] text-slate-500">${c.speak_rate === null || c.speak_rate === undefined ? 'default' : 'apna rate'}</div>`}</td>
              <td class="${PK.cls.td} text-right">${typeof left === 'number' ? nf(left) : left}</td>
              <td class="${PK.cls.td} text-right">${nf(b.msgs)} · ${nf(b.spk)}</td>
              <td class="${PK.cls.td} text-right">${rs(b.spent)}</td>
              <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5 flex-wrap">
                <button data-wadd="${esc(c.id)}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">+ Add funds</button>
                <button data-wded="${esc(c.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">− Deduct</button>
                <button data-wrate="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">AI rate</button>
                <button data-wspk="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 whitespace-nowrap" ${c.speak_enabled === undefined ? 'disabled title="supabase/v8-upgrade.sql chalaiye"' : ''}>Speaking rate</button>
                <button data-whist="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">History</button></div></td></tr>`; }).join('')}</tbody></table>` : '<p class="text-slate-500 py-8 text-center">Koi client nahi</p>'}</div>
        </section></div>`;
      root.querySelector('#wl-q').oninput = PK.u.debounce((e) => { W.q = e.target.value; again(); }, 400);
      root.querySelectorAll('[data-wadd]').forEach((b) => (b.onclick = () => PK.walletAdjust(find(b.dataset.wadd), again, 'add')));
      root.querySelectorAll('[data-wded]').forEach((b) => (b.onclick = () => PK.walletAdjust(find(b.dataset.wded), again, 'deduct')));
      root.querySelectorAll('[data-wrate]').forEach((b) => (b.onclick = () => aiRateForm(find(b.dataset.wrate), again)));
      root.querySelectorAll('[data-wspk]').forEach((b) => (b.onclick = () => speakRateForm(find(b.dataset.wspk), again)));
      root.querySelectorAll('[data-whist]').forEach((b) => (b.onclick = () => walletHistory(find(b.dataset.whist))));
    }
  }
  function speakRateForm(c, done) {
    const sp = PK.state.speak || { rate: 0.05, gst: 18 };
    const m = PK.modal({ title: `Speaking charge – ${c.business_name}`, body: `
      <form class="space-y-3">
        <label class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2"><span class="text-sm font-semibold">AI Speaking is client ke liye ON</span><input type="checkbox" name="on" ${c.speak_enabled !== false ? 'checked' : ''} class="w-6 h-6 accent-blue-600"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">₹ per spoken reply <span class="font-normal text-slate-400">(khali = default ₹${esc(num(sp.rate))})</span></span><input name="rate" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${c.speak_rate === null || c.speak_rate === undefined ? '' : esc(num(c.speak_rate))}"></label>
        <p class="text-sm" data-prev></p>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save</button>
      </form>` });
    const f = m.el.querySelector('form');
    const prev = () => { const r = f.elements.rate.value === '' ? num(sp.rate) : num(f.elements.rate.value); m.el.querySelector('[data-prev]').innerHTML = `Har bola gaya jawab: <b>₹${Math.round(r * (1 + num(sp.gst) / 100) * 10000) / 10000}</b> (GST ${esc(num(sp.gst))}% ke saath)`; };
    f.addEventListener('input', prev); prev();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = f.elements.rate.value.trim();
      try { await updateClient(c.id, { speak_enabled: f.elements.on.checked, speak_rate: v === '' ? null : Math.max(0, num(v)) }, 'Speaking charge save ho gaya'); m.close(); if (done) done(); }
      catch (x) { const er = m.el.querySelector('[data-err]'); er.textContent = x.message; er.classList.remove('hidden'); }
    };
  }

  /** Add funds / deduct — Super Admin only (database function checks it too). */
  PK.walletAdjust = (c, done, mode = 'add') => {
    if (!c) return;
    const m = PK.modal({ title: `Wallet – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="bg-slate-50 rounded-xl p-3 flex justify-between"><span class="text-slate-600">Abhi balance</span><b class="text-lg">${rs(c.wallet_balance)}</b></div>
        <div class="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Type">
          <label class="flex items-center gap-2 rounded-xl border border-slate-300 p-3"><input type="radio" name="kind" value="add" ${mode === 'add' ? 'checked' : ''} class="accent-emerald-600"> <b>+ Add funds</b></label>
          <label class="flex items-center gap-2 rounded-xl border border-slate-300 p-3"><input type="radio" name="kind" value="deduct" ${mode === 'deduct' ? 'checked' : ''} class="accent-red-600"> <b>− Deduct / adjust</b></label>
        </div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Amount ₹</span><input name="amt" type="number" min="0.01" step="0.01" required inputmode="decimal" class="${PK.cls.input} text-lg font-bold"></label>
        <div class="flex flex-wrap gap-2">${[100, 250, 500, 1000, 2000].map((v) => `<button type="button" data-amt="${v}" class="${PK.cls.btnSm} bg-slate-100">₹${v}</button>`).join('')}</div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Note</span><input name="note" maxlength="200" class="${PK.cls.input}" placeholder="e.g. UPI recharge 03 Dec"></label>
        <p class="text-xs text-slate-500" data-prev></p>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    const prev = () => { const a = num(f.elements.amt.value), sign = f.elements.kind.value === 'add' ? 1 : -1; m.el.querySelector('[data-prev]').textContent = a ? `Naya balance: ${rs(num(c.wallet_balance) + sign * a)} · ~${nf(Math.floor((num(c.wallet_balance) + sign * a) / (PK.plans.aiFee(c) || 1)))} AI messages` : ''; };
    f.addEventListener('input', prev); f.addEventListener('change', prev);
    m.el.querySelectorAll('[data-amt]').forEach((b) => (b.onclick = () => { f.elements.amt.value = b.dataset.amt; prev(); }));
    f.onsubmit = async (e) => {
      e.preventDefault();
      const a = num(f.elements.amt.value);
      if (!(a > 0)) { err.textContent = 'Amount daaliye'; err.classList.remove('hidden'); return; }
      const amount = f.elements.kind.value === 'add' ? a : -a;
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
      const { data, error } = await PK.sb.rpc('pk_wallet_adjust', { p_client: String(c.id), p_amount: amount, p_note: f.elements.note.value.trim() || null });
      if (error) { err.textContent = error.message; err.classList.remove('hidden'); btn.disabled = false; return; }
      PK.updateClientLocal(c.id, { wallet_balance: data.balance });
      m.close(); PK.toast(`${c.business_name}: wallet ${rs(data.balance)}`); if (done) done();
    };
  };
  function aiRateForm(c, done) {
    if (PK.aiFee) return PK.aiFee.rateForm(c, done);      // v11: Gemini charge + service charge + GST
    const m = PK.modal({ title: `AI rate – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">₹ per AI message</span><input name="rate" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(num(c.ai_rate))}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GST %</span><input name="gst" type="number" min="0" max="28" step="0.01" class="${PK.cls.input}" value="${esc(num(c.ai_gst ?? 18))}"></label>
        </div>
        <p class="text-sm" data-prev></p>
        <p class="text-xs text-slate-500">Default ₹0.10 + 18% GST = ₹0.118 per message. 0 = is client ke liye AI free.</p>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save rate</button>
      </form>` });
    const f = m.el.querySelector('form');
    const prev = () => { m.el.querySelector('[data-prev]').innerHTML = `Har message: <b>₹${PK.plans.aiFee({ ai_rate: num(f.elements.rate.value), ai_gst: num(f.elements.gst.value) })}</b>`; };
    f.addEventListener('input', prev); prev();
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await updateClient(c.id, { ai_rate: Math.max(0, num(f.elements.rate.value)), ai_gst: Math.max(0, num(f.elements.gst.value)) }, 'AI rate save ho gaya'); m.close(); if (done) done(); }
      catch (x) { const er = m.el.querySelector('[data-err]'); er.textContent = x.message; er.classList.remove('hidden'); }
    };
  }
  async function walletHistory(c) {
    const m = PK.modal({ title: `Wallet history – ${c.business_name}`, wide: true, body: '<p class="text-slate-500">Loading…</p>' });
    let rows = [];
    try { rows = await PK.db.run(PK.sb.from('wallet_txns').select('*').eq('client_id', String(c.id)).order('created_at', { ascending: false }).limit(300)); } catch (e) { m.el.innerHTML = `<p class="text-red-700">${esc(e.message)}</p>`; return; }
    const label = { credit: ['green', 'Added'], debit: ['red', 'Deducted'], adjust: ['amber', 'Adjust'], ai: ['blue', 'AI message'], speak: ['blue', 'AI speaking'] };
    m.el.innerHTML = rows.length ? `<div class="overflow-x-auto max-h-[60vh]"><table class="w-full text-sm"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">Type</th><th class="${PK.cls.th}">Note</th><th class="${PK.cls.th}">By</th><th class="${PK.cls.th} text-right">Amount</th><th class="${PK.cls.th} text-right">Balance</th></tr></thead>
      <tbody>${rows.map((t) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} whitespace-nowrap text-xs">${esc(PK.u.fmtDate(t.created_at))}</td><td class="${PK.cls.td}">${PK.badge(...(label[t.kind] || ['gray', t.kind]))}</td><td class="${PK.cls.td} text-slate-600">${esc(t.note || '')}</td><td class="${PK.cls.td} text-xs">${esc(t.by_name || '')}</td>
        <td class="${PK.cls.td} text-right font-semibold ${num(t.amount) < 0 ? 'text-red-600' : 'text-emerald-700'}">${num(t.amount) > 0 ? '+' : ''}${rs(t.amount)}</td><td class="${PK.cls.td} text-right">${rs(t.balance_after)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="text-slate-500">Abhi koi entry nahi.</p>';
  }

  /* =====================================================================
     v6 · SUBSCRIPTION PLANS editor (names, user slabs, price / user / month, GST %, features)
     ===================================================================== */
  /* ---------- v7: Customer Support card (saved in app_settings; shown to clients, staff and optionally the Sign-In page) ---------- */
  function supportEditor() {
    const sc = PK.state.supportCard || {};
    const sw = (name, on, label, sub) => `<label class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2"><span><span class="block text-sm font-semibold">${label}</span><span class="block text-xs text-slate-500">${sub}</span></span>
      <input type="checkbox" name="${name}" ${on ? 'checked' : ''} class="w-6 h-6 accent-blue-600 flex-none"></label>`;
    const m = PK.modal({ title: 'Customer Support — details', wide: true, body: `
      <form class="grid lg:grid-cols-2 gap-5">
        <div class="space-y-3">
          ${sw('enabled', sc.enabled, 'Customer Support button ON', 'Clients aur staff ko portal ke header / menu mein dikhega')}
          ${sw('onLogin', sc.onLogin !== false, 'Sign-In page par bhi dikhao', 'Naye visitors bhi sampark kar sakein')}
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Quote (card ke upar)</span><textarea name="quote" rows="3" maxlength="200" class="${PK.cls.input} !h-auto py-2" placeholder="${esc(PK.support ? PK.support.DEFAULT_QUOTE : '')}">${esc(sc.quote || '')}</textarea></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">WhatsApp number</span><input name="whatsapp" type="tel" inputmode="tel" maxlength="16" class="${PK.cls.input}" value="${esc(sc.whatsapp || '')}" placeholder="10 digit, e.g. 98XXXXXXXX"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Phone number (call)</span><input name="phone" type="tel" inputmode="tel" maxlength="16" class="${PK.cls.input}" value="${esc(sc.phone || '')}" placeholder="10 digit ya landline +91…"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Email address</span><input name="email" type="email" maxlength="120" class="${PK.cls.input}" value="${esc(sc.email || '')}" placeholder="support@…"></label>
          <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
          <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save</button>
        </div>
        <div><div class="text-xs font-semibold text-slate-500 mb-2">Live preview</div><div data-prev class="rounded-2xl border border-slate-200 overflow-hidden bg-white"></div></div>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]'), prev = m.el.querySelector('[data-prev]');
    const val = () => ({ enabled: f.elements.enabled.checked, onLogin: f.elements.onLogin.checked, quote: f.elements.quote.value.trim(), whatsapp: f.elements.whatsapp.value.trim(), phone: f.elements.phone.value.trim(), email: f.elements.email.value.trim() });
    const draw = () => { prev.innerHTML = PK.support ? PK.support.cardHTML(val()) : ''; };
    f.addEventListener('input', draw); draw();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = val(), bad = [];
      const digits = (x) => String(x || '').replace(/\D/g, '');
      if (v.whatsapp && !(PK.support && PK.support.waNumber(v.whatsapp))) bad.push('WhatsApp number sahi nahi (10 digit Indian mobile ya +country code)');
      if (v.phone && digits(v.phone).length < 8) bad.push('Phone number sahi nahi');
      if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) bad.push('Email sahi nahi');
      if (v.enabled && !v.whatsapp && !v.phone && !v.email) bad.push('ON karne ke liye kam se kam ek — WhatsApp, phone ya email — daaliye');
      if (bad.length) { err.textContent = bad.join(' · '); err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button'); btn.disabled = true;
      const { data, error } = await PK.sb.from('app_settings').update({ support_enabled: v.enabled, support_on_login: v.onLogin, support_quote: v.quote || null, support_whatsapp: v.whatsapp || null,
        support_phone: v.phone || null, support_email: v.email || null, updated_at: new Date().toISOString() }).eq('id', 1).select('id');
      btn.disabled = false;
      if (error) { err.textContent = /support_|schema cache/.test(error.message) ? 'Pehle Supabase mein supabase/v7-upgrade.sql chalaiye.' : error.message; err.classList.remove('hidden'); return; }
      if (!data || !data.length) { err.textContent = 'Save blocked — Super Admin login / supabase/v7-upgrade.sql check kariye'; err.classList.remove('hidden'); return; }
      PK.state.supportCard = v; PK.emit('brand:loaded');
      m.close(); PK.toast(v.enabled ? 'Customer Support card save ho gaya — sabko dikhega' : 'Customer Support save ho gaya (OFF)'); PK.show('admin');
    };
  }

  function plansEditor() {
    const plans = JSON.parse(JSON.stringify(PK.plans.list()));
    const m = PK.modal({ title: 'Edit subscription plans', wide: true, body: `
      <form class="space-y-4">
        ${plans.map((p, i) => `<fieldset class="rounded-2xl border border-slate-200 p-3 space-y-2" data-plan-i="${i}">
          <legend class="px-2 text-sm font-bold">Plan ${i + 1}</legend>
          <div class="grid sm:grid-cols-4 gap-2">
            <label class="block sm:col-span-2"><span class="block text-xs font-semibold text-slate-500 mb-1">Plan name</span><input data-k="name" required maxlength="30" class="${PK.cls.input}" value="${esc(p.name)}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Users from</span><input data-k="min_users" type="number" min="1" class="${PK.cls.input}" value="${esc(p.min_users)}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Users up to <span class="font-normal">(khaali = no limit)</span></span><input data-k="max_users" type="number" min="1" class="${PK.cls.input}" value="${esc(p.max_users ?? '')}"></label>
            <label class="block sm:col-span-2"><span class="block text-xs font-semibold text-slate-500 mb-1">Tagline</span><input data-k="tagline" maxlength="80" class="${PK.cls.input}" value="${esc(p.tagline || '')}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">₹ / user / month</span><input data-k="price" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(p.price)}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">GST %</span><input data-k="gst" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(p.gst)}"></label>
            <label class="block sm:col-span-3"><span class="block text-xs font-semibold text-slate-500 mb-1">Features (ek line = ek point)</span><textarea data-k="features" rows="3" class="${PK.cls.input} !h-auto py-2">${esc((p.features || []).join('\n'))}</textarea></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Colour</span><select data-k="tone" class="${PK.cls.input}">${[['blue', 'Blue · diamond'], ['gold', 'Gold · star'], ['purple', 'Purple · laurel']].map(([v, l]) => `<option value="${v}" ${p.tone === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          </div></fieldset>`).join('')}
        <p data-err class="text-sm text-red-700 hidden"></p>
        <div class="flex flex-wrap gap-2"><button class="${PK.cls.btn} flex-1 bg-wa text-white hover:bg-wa-dark">Save plans</button><button type="button" data-reset class="${PK.cls.btn} bg-white border border-slate-300">Reset to default</button></div>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    const save = async (list) => {
      const rows = await PK.db.run(PK.sb.from('app_settings').update({ plans: list, updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
      if (!rows.length) throw new Error('Save blocked — supabase/v7-upgrade.sql chalaiye');
      PK.state.plans = list; m.close(); PK.toast('Plans save ho gaye'); PK.show('admin');
    };
    m.el.querySelector('[data-reset]').onclick = async () => { try { await save(PK.plans.defaults()); } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); } };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const out = [...f.querySelectorAll('[data-plan-i]')].map((fs, i) => {
        const v = (k) => fs.querySelector(`[data-k="${k}"]`).value;
        return { id: plans[i].id, name: v('name').trim(), tagline: v('tagline').trim(), min_users: Math.max(1, Math.round(num(v('min_users')) || 1)), max_users: v('max_users') === '' ? null : Math.max(1, Math.round(num(v('max_users')))),
          price: Math.max(0, num(v('price'))), gst: Math.max(0, num(v('gst'))), features: v('features').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8), tone: v('tone') };
      });
      const bad = out.find((p) => !p.name || (p.max_users !== null && p.max_users < p.min_users));
      if (bad) { err.textContent = `${bad.name || 'Plan'}: naam zaroori, aur "up to" ≥ "from"`; err.classList.remove('hidden'); return; }
      try { await save(out); } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); }
    };
  }

  /** c = client to edit (null = new). prefill = values for a new client (e.g. from a sign-up request). onCreated(result) after create. */
  /* v62: Add Client → AI features ON/OFF (chat & mic, speaking, charges) and an optional opening wallet fund */
  function newExtras() {
    const sp = PK.state.speak || {};
    const tg = (n, label, hint, on) => `<label class="flex items-start gap-3 rounded-xl border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50"><input type="checkbox" name="${n}" class="mt-1 w-5 h-5 accent-emerald-600 flex-none" ${on ? 'checked' : ''}>
      <span><span class="block font-semibold">${label}</span><span class="block text-xs text-slate-500">${hint}</span></span></label>`;
    const inp = (n, label, v) => `<label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">${label}</span><input name="${n}" type="number" min="0" step="0.01" inputmode="decimal" class="${PK.cls.input}" value="${esc(v)}"></label>`;
    return `<div class="pt-3 border-t border-slate-200 space-y-2" data-aibox>
        <div class="text-sm font-bold text-slate-600">🤖 AI features <span class="font-normal text-slate-400">(baad mein bhi badal sakte hain)</span></div>
        <div class="grid sm:grid-cols-2 gap-2">
          ${tg('x_ai', 'AI chat & mic', 'Bolkar / likhkar bill banana (AI se samajhna)', true)}
          ${tg('x_speak', 'AI Speaking 🔊', 'Jawab bolkar sunana', true)}
          ${tg('x_chg_cmd', 'Command ka charge', 'Har AI command par wallet se katega', true)}
          ${tg('x_chg_voice', 'Voice → text ka charge', 'Mic se bola hua likhne par', false)}
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          ${inp('x_rate_cmd', '₹ / command (+GST)', 0.35)}
          ${inp('x_rate_voice', '₹ / voice → text (+GST)', 0.35)}
          ${inp('x_gst', 'AI GST %', 18)}
          <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">₹ / spoken reply</span><input name="x_speak_rate" type="number" min="0" step="0.01" inputmode="decimal" class="${PK.cls.input}" placeholder="default ₹${esc(num(sp.rate ?? 0.05))}"></label>
        </div>
      </div>
      <div class="pt-3 border-t border-slate-200 space-y-2">
        <div class="text-sm font-bold text-slate-600">💰 Wallet mein fund <span class="font-normal text-slate-400">(optional)</span></div>
        <div class="grid sm:grid-cols-2 gap-2 items-end">
          <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Amount ₹ (khali = 0)</span><input name="x_fund" type="number" min="0" step="0.01" inputmode="decimal" class="${PK.cls.input} font-bold" placeholder="0"></label>
          <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Note</span><input name="x_fund_note" maxlength="200" class="${PK.cls.input}" value="Opening fund"></label>
        </div>
        <div class="flex flex-wrap gap-2">${[100, 250, 500, 1000, 2000].map((v) => `<button type="button" data-xamt="${v}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">₹${v}</button>`).join('')}</div>
      </div>`;
  }
  /** v62: save the AI switches on the new client — only the columns this database has — then the opening wallet fund */
  async function applyExtras(id, E) {
    const have = (PK.state.clients || []).find((x) => x.speak_enabled !== undefined || x.ai_price_mode !== undefined) || null;
    const ok = (k) => !have || Object.prototype.hasOwnProperty.call(have, k);
    const patch = {};
    const put = (k, v) => { if (ok(k)) patch[k] = v; };
    put('ai_enabled', !!E.x_ai.checked); put('speak_enabled', !!E.x_ai.checked && !!E.x_speak.checked);
    put('ai_charge_chat', !!E.x_chg_cmd.checked); put('ai_charge_voice', !!E.x_chg_voice.checked);
    put('ai_price_mode', 'fixed');   // the ₹ / command and ₹ / voice rates above are what the shop pays
    put('ai_rate_cmd', E.x_rate_cmd.value === '' ? 0.35 : Math.max(0, num(E.x_rate_cmd.value)));
    put('ai_rate_voice', E.x_rate_voice.value === '' ? 0.35 : Math.max(0, num(E.x_rate_voice.value)));
    put('ai_gst', E.x_gst.value === '' ? 18 : Math.min(28, Math.max(0, num(E.x_gst.value))));
    if (E.x_speak_rate.value !== '') put('speak_rate', Math.max(0, num(E.x_speak_rate.value)));
    const notes = [];
    if (Object.keys(patch).length) {
      try { await updateClient(id, patch); } catch (x) { notes.push('AI settings save nahi hui — client ke card par switches se kariye'); }
    }
    const fund = num(E.x_fund.value);
    if (fund > 0) {
      const { data, error } = await PK.sb.rpc('pk_wallet_adjust', { p_client: String(id), p_amount: fund, p_note: E.x_fund_note.value.trim() || 'Opening fund' });
      if (error) notes.push(`Wallet fund nahi juda: ${error.message}`); else PK.updateClientLocal(id, { wallet_balance: data.balance });
    }
    return { notes, fund };
  }
  function clientForm(c, prefill = null, onCreated = null) {
    const edit = !!c;
    const pf = prefill || {};
    const m = PK.modal({ title: edit ? `Edit – ${c.business_name}` : 'Naya Client / Add Client', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Business name</span><input name="business_name" required class="${PK.cls.input}" value="${esc(c ? c.business_name : pf.business_name || '')}" placeholder="e.g. Sharma Hardware"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Owner name</span><input name="owner_name" class="${PK.cls.input}" value="${esc(c ? c.owner_name || '' : pf.owner_name || '')}" placeholder="e.g. Rajesh Sharma"></label>
        <div class="grid grid-cols-2 ${edit ? 'sm:grid-cols-3' : ''} gap-3 items-end">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Badge (initials)</span><div class="flex items-center gap-2"><span data-mono-prev></span><input name="monogram" maxlength="3" autocapitalize="characters" class="${PK.cls.input} uppercase font-bold tracking-wider" value="${esc(c ? c.monogram || PK.plans.initials(c.business_name) : pf.business_name ? PK.plans.initials(pf.business_name) : '')}"></div></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Subscription plan</span><select name="plan_tier" class="${PK.cls.input}"><option value="">Auto (users se)</option>${PK.plans.list().map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
          ${edit ? `<label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">AI ₹ / command <span class="font-normal text-slate-400">+ GST</span></span><input name="ai_rate_cmd" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(c && c.ai_rate_cmd !== undefined && c.ai_rate_cmd !== null ? c.ai_rate_cmd : 0.35)}"></label>` : ''}
        </div>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Plan status</span><select name="plan_status" class="${PK.cls.input}">${PK.C.PLANS.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
          <label class="flex items-center gap-2 mt-6"><input type="checkbox" name="gst_enabled" class="w-5 h-5 accent-blue-600"> <span class="font-semibold">GST ON</span></label>
        </div>
        <div class="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200">
          <div class="col-span-2 text-sm font-bold text-slate-600">GST & address (E-Way Bill ke liye)</div>
          <label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">GSTIN</span><input name="gstin" maxlength="15" class="${PK.cls.input} uppercase font-mono" value="${esc(c ? c.gstin || '' : '')}"></label>
          <label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">State</span><select name="state_code" class="${PK.cls.input}">${PK.stateOptions(c && c.state_code)}</select></label>
          <label class="block col-span-2"><span class="block text-sm font-semibold text-slate-600 mb-1">Address</span><input name="address" class="${PK.cls.input}" value="${esc(c ? c.address || '' : '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">City / Place</span><input name="place" class="${PK.cls.input}" value="${esc(c ? c.place || '' : '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Pincode</span><input name="pincode" maxlength="6" inputmode="numeric" class="${PK.cls.input}" value="${esc(c ? c.pincode || '' : '')}"></label>
        </div>
        ${edit ? `<div class="pt-2 border-t border-slate-200 space-y-2" data-ewb>
          <div class="text-sm font-bold text-slate-600">E-Way Bill API login <span data-ewb-state class="font-normal text-slate-400">loading…</span></div>
          <p class="text-xs text-slate-500">Client ke ewaybillgst.gov.in account mein: Registration → For GSP → apna GSP chunkar API username/password banaiye, phir yahan daaliye. Password server par rehta hai, browser mein nahi aata.</p>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">API username</span><input name="ewb_user" autocomplete="off" class="${PK.cls.input}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">API password</span><input name="ewb_pass" type="password" autocomplete="new-password" class="${PK.cls.input}" placeholder="khaali = purana rakho"></label>
          </div></div>` : `${newExtras()}<div class="pt-3 border-t border-slate-200 space-y-2">
            <label class="flex items-center gap-2"><input type="checkbox" name="mklogin" checked class="w-5 h-5 accent-blue-600"> <span class="text-sm font-bold text-slate-700">Owner ka login abhi banao (User ID + Password)</span></label>
            <div data-loginbox class="grid sm:grid-cols-2 gap-3 bg-blue-50/60 rounded-xl p-3">
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">User ID</span><input name="lid" class="${PK.cls.input} font-mono lowercase" placeholder="e.g. sharma.hardware" autocapitalize="none"></label>
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Password</span><div class="flex gap-2"><input name="lpw" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-white border border-slate-300">New</button></div></label>
              <p class="sm:col-span-2 text-xs text-slate-500">Password baad mein "Manage" se reset ho sakta hai. Warehouse client khud banayega (koi default nahi).</p>
            </div><div data-out></div></div>`}
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Create client'}</button>
      </form>`, wide: true });
    const f = m.el.querySelector('form');
    f.elements.plan_status.value = c ? (c.plan_status || 'Active') : 'Trial';
    f.elements.plan_tier.value = c && c.plan_tier ? c.plan_tier : pf.plan_tier || '';
    const monoPrev = () => { m.el.querySelector('[data-mono-prev]').innerHTML = PK.logoHTML({ business_name: f.elements.business_name.value, monogram: f.elements.monogram.value }, 40); };
    f.elements.monogram.oninput = () => { f.elements.monogram.dataset.touched = '1'; f.elements.monogram.value = f.elements.monogram.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase(); monoPrev(); };
    f.elements.business_name.addEventListener('input', () => { if (!f.elements.monogram.dataset.touched && !edit) f.elements.monogram.value = PK.plans.initials(f.elements.business_name.value); monoPrev(); });
    monoPrev();
    f.elements.gst_enabled.checked = c ? !!c.gst_enabled : true;
    const err = m.el.querySelector('[data-err]');
    if (!edit) {
      const E0 = f.elements, box = m.el.querySelector('[data-loginbox]');
      E0.mklogin.onchange = () => box.classList.toggle('hidden', !E0.mklogin.checked);
      m.el.querySelector('[data-gen]').onclick = () => (E0.lpw.value = genPassword());
      E0.business_name.oninput = () => { if (!E0.lid.dataset.touched) E0.lid.value = suggestId({ business_name: E0.business_name.value }); };
      E0.lid.oninput = () => (E0.lid.dataset.touched = '1');
      if (pf.business_name) E0.lid.value = suggestId({ business_name: pf.business_name });
      m.el.querySelectorAll('[data-xamt]').forEach((b) => (b.onclick = () => { E0.x_fund.value = b.dataset.xamt; }));
      const sync = () => { E0.x_speak.disabled = !E0.x_ai.checked; E0.x_chg_voice.disabled = !E0.x_ai.checked; };   // speaking / voice need AI on
      E0.x_ai.onchange = sync; sync();
    }
    if (edit) PK.api('admin', { action: 'ewb_get', client_id: c.id }).then((r) => {
      f.elements.ewb_user.value = r.ewb_username || '';
      m.el.querySelector('[data-ewb-state]').textContent = r.configured ? `· saved ✓ (${r.mode === 'live' ? r.env : 'simulator mode'})` : '· not set';
    }).catch((x) => { m.el.querySelector('[data-ewb-state]').textContent = '· ' + x.message; });
    f.elements.gstin.oninput = () => { const g = f.elements.gstin.value.toUpperCase(); if (/^\d{2}/.test(g) && !f.elements.state_code.value) f.elements.state_code.value = String(Number(g.slice(0, 2))); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const E = f.elements;
      const row = { business_name: E.business_name.value.trim(), owner_name: E.owner_name.value.trim() || null, plan_status: E.plan_status.value, gst_enabled: E.gst_enabled.checked,
        gstin: E.gstin.value.trim().toUpperCase() || null, address: E.address.value.trim() || null, place: E.place.value.trim() || null,
        pincode: E.pincode.value.replace(/\D/g, '') || null, state_code: E.state_code.value ? Number(E.state_code.value) : null,
        monogram: E.monogram.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || PK.plans.initials(E.business_name.value), plan_tier: E.plan_tier.value || null,
        ...(edit ? { ai_rate_cmd: E.ai_rate_cmd.value === '' ? 0.35 : Math.max(0, num(E.ai_rate_cmd.value)) } : {}) };   // v50: fixed ₹ per command · v62: new client → AI section
      const bad = [];
      if (!row.business_name) bad.push('Business name zaroori hai');
      if (row.gstin && !PK.GSTIN_RE.test(row.gstin)) bad.push('GSTIN format galat hai');
      if (row.pincode && !/^\d{6}$/.test(row.pincode)) bad.push('Pincode 6 digit');
      if (!edit && E.x_fund && num(E.x_fund.value) < 0) bad.push('Wallet amount minus nahi ho sakta');
      if (bad.length) { err.textContent = bad.join(' · '); err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button:last-of-type'); btn.disabled = true;
      try {
        if (edit) {
          await updateClient(c.id, row, 'Client update ho gaya');
          if (E.ewb_user.value.trim() || E.ewb_pass.value) {
            await PK.api('admin', { action: 'ewb_set', client_id: c.id, ewb_gstin: row.gstin, ewb_username: E.ewb_user.value.trim(), ewb_password: E.ewb_pass.value });
            PK.toast('E-Way API login save ho gaya');
          }
        }
        else {
          const login = E.mklogin.checked ? { login_id: E.lid.value.trim().toLowerCase(), password: E.lpw.value, display_name: row.owner_name } : null;
          if (login && (!login.login_id || login.password.length < 8)) { err.textContent = 'User ID aur kam se kam 8 character ka password daaliye'; err.classList.remove('hidden'); btn.disabled = false; return; }
          const r = await PK.api('admin', { action: 'client_create', ...row, login });
          if (onCreated) { try { await onCreated(r); } catch (x) { /* request marking is best effort */ } }
          await PK.loadClients();
          const ex = r && r.client ? await applyExtras(r.client.id, E) : { notes: [], fund: 0 };   // v62
          await PK.loadClients(); PK.renderChrome();
          PK.toast(`${row.business_name} add ho gaya${ex.fund > 0 && !ex.notes.some((t) => /Wallet/.test(t)) ? ` · wallet ${rs(ex.fund)}` : ''}`);
          for (const t of ex.notes) PK.toast(t, 'warn');
          if (login) {
            m.el.querySelector('[data-out]').innerHTML = credentialCard(r.login_id, login.password, row); bindCopy(m.el, r.login_id, login.password, row);
            btn.textContent = 'Done'; btn.disabled = false;
            f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); };
            return;
          }
        }
        m.close(); PK.show('admin');
      } catch (x) { if (x && x.message && x.message !== 'blocked') { err.textContent = x.message; err.classList.remove('hidden'); } btn.disabled = false; }
    };
  }

  /* ---------- E-Way Bill API Config (plug-and-play: env vars or this panel) ---------- */
  const EWB_UI = [
    ['mode', 'Mode', 'select', 'simulator = no government call · sandbox = provider test server · live = real NIC E-Way Bills', 'EWB_MODE'],
    ['provider_url', 'Provider / GSP base URL', 'text', 'e.g. https://api-sandbox.your-gsp.com/ewb/v1.03', 'EWB_PROVIDER_URL'],
    ['client_id', 'Client ID (from GSP / NIC)', 'text', 'Sent as "client-id" header', 'EWB_CLIENT_ID'],
    ['client_secret', 'Client Secret', 'secret', 'Sent as "client-secret" header', 'EWB_CLIENT_SECRET'],
    ['auth_path', 'Auth path', 'text', 'Default /auth (some GSPs: /authenticate)', 'EWB_AUTH_PATH'],
    ['api_path', 'API path', 'text', 'Default /ewayapi', 'EWB_API_PATH'],
    ['auth_style', 'Auth style', 'style', 'v103 = whole payload encrypted (most GSPs) · legacy = password & key encrypted separately', 'EWB_AUTH_STYLE'],
    ['public_key', 'Public key (PEM)', 'secretarea', 'From your GSP / NIC — -----BEGIN PUBLIC KEY-----', 'EWB_PUBLIC_KEY'],
    ['gsp_headers', 'Extra headers (JSON)', 'secretarea', 'e.g. {"X-CT-Auth-Token":"…"}', 'EWB_GSP_HEADERS'],
  ];
  async function ewbConfigSection(box) {
    if (!box) return;
    box.innerHTML = '<h2 class="font-head text-xl font-bold">E-Way Bill API Config</h2><p class="text-sm text-slate-500 mt-1">Loading…</p>';
    let cfg;
    try { cfg = (await PK.api('admin', { action: 'ewb_config_get' })).fields; }
    catch (e) { box.innerHTML = `<h2 class="font-head text-xl font-bold">E-Way Bill API Config</h2><p class="text-sm text-red-700 mt-1">${esc(e.message)}</p>`; return; }
    const src = (f) => (f.source === 'env' ? PK.badge('blue', 'Vercel env (locked)') : f.source === 'panel' ? PK.badge('green', 'Saved here') : PK.badge('gray', 'Default'));
    const clients = PK.state.clients;
    box.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 mb-1"><h2 class="font-head text-xl font-bold mr-auto">E-Way Bill API Config</h2>${PK.badge(cfg.mode.value === 'live' ? 'green' : cfg.mode.value === 'sandbox' ? 'blue' : 'amber', (cfg.mode.value || 'simulator').toUpperCase())}</div>
      <p class="text-sm text-slate-500 mb-4">Provider details yahan ek baar bhariye (ya Vercel env mein) — code badalne ki zaroorat nahi. Har client ka NIC/GSP API username-password client ke <b>Edit</b> mein jata hai. Secret values kabhi browser mein wapas nahi aati.</p>
      <form class="grid md:grid-cols-2 gap-3">
        ${EWB_UI.map(([k, label, type, hint, env]) => { const f = cfg[k] || { source: 'default', value: '', set: false }; const locked = f.source === 'env'; return `
          <label class="block ${type === 'secretarea' ? 'md:col-span-2' : ''}"><span class="flex items-center gap-2 text-sm font-semibold text-slate-600 mb-1">${label} ${src(f)}</span>
            ${type === 'select' ? `<select name="${k}" ${locked ? 'disabled' : ''} class="${PK.cls.input}">${['simulator', 'sandbox', 'live'].map((o) => `<option ${f.value === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
            : type === 'style' ? `<select name="${k}" ${locked ? 'disabled' : ''} class="${PK.cls.input}">${['v103', 'legacy'].map((o) => `<option ${f.value === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
            : type === 'secret' ? `<input name="${k}" type="password" autocomplete="new-password" ${locked ? 'disabled' : ''} class="${PK.cls.input}" placeholder="${f.set ? '•••••••• (saved — khaali chhodo to wahi rahega)' : 'not set'}">`
            : type === 'secretarea' ? `<textarea name="${k}" rows="3" ${locked ? 'disabled' : ''} class="${PK.cls.input} !h-auto py-2 font-mono text-xs" placeholder="${f.set ? '(saved — khaali chhodo to wahi rahega)' : esc(hint)}"></textarea>`
            : `<input name="${k}" ${locked ? 'disabled' : ''} class="${PK.cls.input}" value="${esc(f.value)}" placeholder="${esc(hint)}">`}
            <span class="block text-xs text-slate-500 mt-1">${esc(hint)} · env: <code>${env}</code></span></label>`; }).join('')}
        <div class="md:col-span-2 flex flex-wrap items-end gap-2 pt-2 border-t border-slate-100">
          <button class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">Save E-Way config</button>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Test login with client</span><select data-tclient class="h-11 rounded-xl border border-slate-300 px-2 bg-white">${clients.map((c) => `<option value="${esc(c.id)}">${esc(c.business_name)}</option>`).join('') || '<option value="">No clients</option>'}</select></label>
          <button type="button" data-test class="${PK.cls.btn} bg-white border border-slate-300">Test connection</button>
          <span data-res class="text-sm"></span>
        </div>
      </form>`;
    const f = box.querySelector('form'), res = box.querySelector('[data-res]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const settings = {};
      for (const [k] of EWB_UI) { const el = f.elements[k]; if (el && !el.disabled) settings[k] = el.value; }
      try { await PK.api('admin', { action: 'ewb_config_set', settings }); PK.toast('E-Way config save ho gaya'); ewbConfigSection(box); }
      catch (x) { res.className = 'text-sm text-red-700'; res.textContent = x.message; }
    };
    box.querySelector('[data-test]').onclick = async () => {
      res.className = 'text-sm text-slate-500'; res.textContent = 'Testing…';
      try { const r = await PK.api('admin', { action: 'ewb_test', client_id: box.querySelector('[data-tclient]').value }); res.className = 'text-sm text-emerald-700 font-semibold'; res.textContent = '✓ ' + r.detail; }
      catch (x) { res.className = 'text-sm text-red-700'; res.textContent = '✕ ' + x.message; }
    };
  }

  /* ---------- Delete client (logins + every record) ---------- */
  function deleteClient(c, login, staffN) {
    if (!c) return;
    const m = PK.modal({ title: `Delete client – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">
          Yeh <b>hamesha ke liye</b> delete karega: client, owner login${login ? ` (<span class="font-mono">${esc(login.login_id)}</span>)` : ''}, ${nf(staffN)} staff login, sab bills, payments, items, parties, warehouses aur E-Way API login. Wapas nahi aayega.
        </div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Confirm karne ke liye business name likhiye: <b>${esc(c.business_name)}</b></span>
          <input name="confirm" autocomplete="off" class="${PK.cls.input}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-red-600 text-white hover:bg-red-700" disabled>Delete permanently</button>
      </form>` });
    const f = m.el.querySelector('form'), btn = f.querySelector('button'), err = m.el.querySelector('[data-err]');
    f.elements.confirm.oninput = () => (btn.disabled = f.elements.confirm.value.trim().toLowerCase() !== c.business_name.trim().toLowerCase());
    f.onsubmit = async (e) => {
      e.preventDefault(); btn.disabled = true; btn.textContent = 'Deleting…';
      try {
        const r = await PK.api('admin', { action: 'client_delete', client_id: c.id, confirm: f.elements.confirm.value });
        if (String(PK.state.clientId) === String(c.id)) { PK.state.clientId = null; PK.state.support = false; try { localStorage.removeItem('pk.client'); } catch (x) {} }
        await PK.loadClients(); PK.renderChrome();
        m.close(); PK.toast(`${c.business_name} delete ho gaya (${r.removed.logins} login, ${r.removed.bills || 0} bills)`); PK.show('admin');
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Delete permanently'; }
    };
  }

  /* ---------- v68 Reset client data (backup on the server first, kept 72 hours) · Backups · Restore ---------- */
  const when = (iso) => (PK.u.fmtDate ? PK.u.fmtDate(iso, true) : new Date(iso).toLocaleString('en-GB'));
  const countLine = (k) => k ? [`${nf(k.bills || 0)} bill`, `${nf(k.payments || 0)} payment`, `${nf(k.purchases || 0)} purchase`, `${nf(k.parties || 0)} party`, `${nf(k.items || 0)} item`, `${nf(k.suppliers || 0)} supplier`].join(' · ') : '';
  const sizeOf = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
  const opt = (name, list) => `<select name="${name}" class="${PK.cls.input}">${list.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select>`;

  async function resetClient(c) {
    if (!c) return;
    const m = PK.modal({ title: `Reset data – ${c.business_name}`, wide: true, body: '<div class="py-6 text-center text-slate-500">Data gin rahe hain…</div>' });
    let pre;
    try { pre = await PK.api('admin', { action: 'client_reset_preview', client_id: c.id }); }
    catch (x) { m.el.querySelector('.py-6').outerHTML = `<div class="py-6 text-center text-red-700">${esc(x.message)}</div>`; return; }
    const k = pre.counts || {};
    m.el.querySelector('.py-6').outerHTML = `
      <form class="space-y-3">
        <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-900">
          🛟 Pehle is client ka <b>poora backup</b> Hostinger server par banega — <b>${nf(pre.keep_hours)} ghante</b> rakha jayega. Us time mein <b>Backups → Wapas lagao</b> se sab wapas aa jayega. Backup na bane to kuch delete nahi hoga.
        </div>
        <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          <b>Saaf hoga:</b> ${nf(k.bills || 0)} bill (${nf(k.bill_lines || 0)} line), ${nf(k.payments || 0)} payment, ${nf(k.purchases || 0)} purchase, ${nf(k.supplier_payments || 0)} supplier payment, ${nf(k.udhaar_entries || 0)} udhaar entry aur History. Bill number phir se shuru honge.
        </div>
        <div class="grid sm:grid-cols-3 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Parties (${nf(k.parties || 0)})</span>${opt('parties', [['keep', 'Rakho — udhaar 0'], ['delete', 'Sab hatao']])}</label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Suppliers (${nf(k.suppliers || 0)})</span>${opt('suppliers', [['keep', 'Rakho — dena 0'], ['delete', 'Sab hatao']])}</label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Items (${nf(k.items || 0)})</span>${opt('items', [['keep', 'Rakho — stock jaisa hai'], ['zero', 'Rakho — stock 0'], ['delete', 'Sab hatao']])}</label>
        </div>
        <p class="text-xs text-slate-500">Nahi badlega: shop ki details, GST, plan, wallet balance, AI fee record, owner / staff login, godown (${nf(k.warehouses || 0)}), E-Way login.</p>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Confirm karne ke liye business name likhiye: <b>${esc(c.business_name)}</b></span>
          <input name="confirm" autocomplete="off" class="${PK.cls.input}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-amber-600 text-white hover:bg-amber-700" disabled>Backup lekar reset karo</button>
      </form>`;
    const f = m.el.querySelector('form'), btn = f.querySelector('button'), err = m.el.querySelector('[data-err]');
    f.elements.confirm.oninput = () => (btn.disabled = f.elements.confirm.value.trim().toLowerCase() !== c.business_name.trim().toLowerCase());
    f.onsubmit = async (e) => {
      e.preventDefault(); btn.disabled = true; btn.textContent = 'Backup ban raha hai, phir reset…'; err.classList.add('hidden');
      try {
        const r = await PK.api('admin', { action: 'client_reset', client_id: c.id, confirm: f.elements.confirm.value,
          options: { parties: f.elements.parties.value, suppliers: f.elements.suppliers.value, items: f.elements.items.value } });
        m.close();
        PK.toast(`✅ ${c.business_name} reset ho gaya · backup ${when(r.backup.created_at)} (${nf(r.keep_hours)} ghante tak wapas la sakte hain)`);
        if (String(PK.state.clientId) === String(c.id) && PK.loadClientData) { try { await PK.loadClientData(); } catch (x) { /* next open loads it */ } }
        backupsOf(c);
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Backup lekar reset karo'; }
    };
  }

  async function backupsOf(c) {
    if (!c) return;
    const m = PK.modal({ title: `Backups – ${c.business_name}`, wide: true, body: '<div data-bl class="py-6 text-center text-slate-500">Load ho rahe hain…</div>' });
    const box = m.el.querySelector('[data-bl]');
    const draw = async () => {
      let r;
      try { r = await PK.api('admin', { action: 'client_backup_list', client_id: c.id }); }
      catch (x) { box.className = 'py-6 text-center text-red-700'; box.textContent = x.message; return; }
      box.className = 'space-y-3';
      box.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>Hostinger server par · har backup <b>${nf(r.keep_hours)} ghante</b> baad apne aap hat jata hai.</span>
          <button type="button" data-now class="${PK.cls.btnSm} bg-slate-900 text-white ml-auto">+ Abhi backup lo</button>
        </div>
        ${r.backups.length ? r.backups.map((b) => `
          <div class="border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
            <div class="min-w-0 flex-1">
              <div class="font-semibold">${esc(when(b.created_at))} <span class="font-normal text-slate-500">· ${esc(b.reason || 'Backup')}${b.by ? ` · ${esc(b.by)}` : ''}</span></div>
              <div class="text-xs text-slate-500">${esc(countLine(b.counts))} · ${esc(sizeOf(b.bytes))} · <b class="${b.hours_left < 12 ? 'text-red-700' : 'text-slate-700'}">${nf(b.hours_left)} ghante baaki</b></div>
            </div>
            <button type="button" data-dl="${esc(b.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Download</button>
            <button type="button" data-restore="${esc(b.id)}" class="${PK.cls.btnSm} bg-emerald-600 text-white hover:bg-emerald-700">Wapas lagao</button>
          </div>`).join('') : '<div class="py-6 text-center text-slate-500">Abhi koi backup nahi hai.</div>'}`;
      box.querySelector('[data-now]').onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = 'Ban raha hai…';
        try { await PK.api('admin', { action: 'client_backup_now', client_id: c.id }); PK.toast('Backup ban gaya'); draw(); }
        catch (x) { PK.toast(x.message, 'error'); e.target.disabled = false; e.target.textContent = '+ Abhi backup lo'; }
      };
      box.querySelectorAll('[data-dl]').forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        try {
          const d = await PK.api('admin', { action: 'client_backup_download', client_id: c.id, backup_id: b.dataset.dl });
          const url = URL.createObjectURL(new Blob([JSON.stringify(d.backup)], { type: 'application/json' }));
          const a = document.createElement('a'); a.href = url; a.download = d.file; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
        } catch (x) { PK.toast(x.message, 'error'); }
        b.disabled = false;
      }));
      box.querySelectorAll('[data-restore]').forEach((b) => (b.onclick = () => restoreBackup(c, r.backups.find((x) => x.id === b.dataset.restore), () => { m.close(); backupsOf(c); })));
    };
    draw();
  }

  function restoreBackup(c, b, done) {
    if (!b) return;
    const m = PK.modal({ title: `Backup wapas lagao – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          Is client ka <b>abhi ka data</b> (bills, payments, purchases, parties, items, godown, History) <b>${esc(when(b.created_at))}</b> wale backup jaisa ho jayega:<br><span class="text-xs">${esc(countLine(b.counts))}</span><br>
          Reset ke baad bane naye bill bhi hat jayenge — isliye pehle <b>abhi ke data ka bhi backup</b> banega (${nf(72)} ghante).
        </div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Confirm karne ke liye business name likhiye: <b>${esc(c.business_name)}</b></span>
          <input name="confirm" autocomplete="off" class="${PK.cls.input}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-emerald-600 text-white hover:bg-emerald-700" disabled>Wapas lagao</button>
      </form>` });
    const f = m.el.querySelector('form'), btn = f.querySelector('button'), err = m.el.querySelector('[data-err]');
    f.elements.confirm.oninput = () => (btn.disabled = f.elements.confirm.value.trim().toLowerCase() !== c.business_name.trim().toLowerCase());
    f.onsubmit = async (e) => {
      e.preventDefault(); btn.disabled = true; btn.textContent = 'Wapas lag raha hai…'; err.classList.add('hidden');
      try {
        const r = await PK.api('admin', { action: 'client_backup_restore', client_id: c.id, backup_id: b.id, confirm: f.elements.confirm.value });
        m.close(); PK.toast(`✅ ${c.business_name}: ${when(b.created_at)} wala data wapas aa gaya (${nf((r.after || {}).bills || 0)} bill)`);
        if (String(PK.state.clientId) === String(c.id) && PK.loadClientData) { try { await PK.loadClientData(); } catch (x) { /* next open loads it */ } }
        if (done) done();
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Wapas lagao'; }
    };
  }

  /* ---------- Client login manager (only admin creates / changes IDs & passwords) ---------- */
  const genPassword = () => { const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; return Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => cs[x % cs.length]).join(''); };
  const suggestId = (c) => String(c.business_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 24) || 'client';

  function credentialCard(id, pw, c) {
    const text = `Pree Khata login – ${c.business_name}\nWebsite: ${location.origin}\nUser ID: ${id}\nPassword: ${pw}`;
    return `<div class="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-1">
      <div class="text-sm font-bold text-emerald-900">Login details — abhi copy kar lijiye, password dobara nahi dikhega</div>
      <div class="font-mono text-sm">User ID: <b>${esc(id)}</b></div><div class="font-mono text-sm">Password: <b>${esc(pw)}</b></div>
      <div class="flex gap-2 pt-2 flex-wrap"><button type="button" data-copycred class="${PK.cls.btnSm} bg-white border border-emerald-300">Copy</button>
      <a class="${PK.cls.btnSm} bg-wa text-white" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Send on WhatsApp</a></div></div>`;
  }
  function bindCopy(el, id, pw, c) {
    const b = el.querySelector('[data-copycred]');
    if (b) b.onclick = async () => { try { await navigator.clipboard.writeText(`Pree Khata login – ${c.business_name}\nWebsite: ${location.origin}\nUser ID: ${id}\nPassword: ${pw}`); b.textContent = 'Copied ✓'; } catch (x) { b.textContent = 'Copy blocked'; } };
  }

  function loginManager(c, login) {
    if (!login) {
      const m = PK.modal({ title: `Create login – ${c.business_name}`, body: `
        <form class="space-y-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Owner ka naam (bill par dikhega)</span><input name="dname" maxlength="40" class="${PK.cls.input}" value="${esc(c.owner_name || '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">User ID</span><input name="lid" required class="${PK.cls.input} font-mono lowercase" value="${esc(suggestId(c))}"><span class="text-xs text-slate-500">3–32 letters/numbers, . _ - allowed</span></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span><div class="flex gap-2"><input name="pw" required minlength="8" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div></label>
          <p data-err class="text-sm text-red-700 hidden"></p><div data-out></div>
          <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Create login</button>
        </form>` });
      const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
      m.el.querySelector('[data-gen]').onclick = () => (f.elements.pw.value = genPassword());
      f.onsubmit = async (e) => {
        e.preventDefault();
        const id = f.elements.lid.value.trim().toLowerCase(), pw = f.elements.pw.value;
        const btn = f.querySelector('button:last-of-type'); btn.disabled = true; err.classList.add('hidden');
        try {
          await PK.api('admin', { action: 'login_create', client_id: c.id, login_id: id, password: pw, display_name: f.elements.dname.value.trim() });
          m.el.querySelector('[data-out]').innerHTML = credentialCard(id, pw, c); bindCopy(m.el, id, pw, c);
          btn.textContent = 'Done'; btn.onclick = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); }; btn.disabled = false;
          f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); };
          PK.toast('Login ban gaya');
        } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
      };
      return;
    }
    const m = PK.modal({ title: `Login – ${c.business_name}`, body: `
      <div class="space-y-4">
        <div class="flex items-center gap-2"><span class="font-mono font-bold">${esc(login.login_id)}</span>${login.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}</div>
        <form data-f="pw" class="space-y-2"><div class="text-sm font-bold text-slate-600">Reset password</div>
          <div class="flex gap-2"><input name="pw" minlength="8" required class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div>
          <button class="${PK.cls.btn} w-full bg-ink text-white">Set new password</button><div data-out></div></form>
        <form data-f="id" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">Change User ID</div>
          <input name="lid" required class="${PK.cls.input} font-mono lowercase" value="${esc(login.login_id)}">
          <button class="${PK.cls.btn} w-full bg-slate-100 hover:bg-slate-200">Save new User ID</button></form>
        <div class="flex gap-2 pt-3 border-t border-slate-200 flex-wrap">
          <button data-toggle class="${PK.cls.btn} flex-1 ${login.disabled ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}">${login.disabled ? 'Enable login' : 'Disable login'}</button>
          <button data-del class="${PK.cls.btn} bg-red-50 text-red-700 hover:bg-red-100">Delete login</button>
        </div>
        <p data-err class="text-sm text-red-700 hidden"></p>
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]');
    const fail = (x) => { err.textContent = x.message; err.classList.remove('hidden'); };
    const fp = el.querySelector('[data-f="pw"]'), fi = el.querySelector('[data-f="id"]');
    el.querySelector('[data-gen]').onclick = () => (fp.elements.pw.value = genPassword());
    fp.onsubmit = async (e) => {
      e.preventDefault(); const pw = fp.elements.pw.value;
      try { await PK.api('admin', { action: 'login_password', user_id: login.user_id, password: pw }); fp.querySelector('[data-out]').innerHTML = credentialCard(login.login_id, pw, c); bindCopy(fp, login.login_id, pw, c); PK.toast('Password badal gaya'); }
      catch (x) { fail(x); }
    };
    fi.onsubmit = async (e) => {
      e.preventDefault();
      try { await PK.api('admin', { action: 'login_rename', user_id: login.user_id, login_id: fi.elements.lid.value.trim().toLowerCase() }); m.close(); PK.toast('User ID badal gaya'); PK.show('admin'); }
      catch (x) { fail(x); }
    };
    el.querySelector('[data-toggle]').onclick = async () => {
      try { await PK.api('admin', { action: login.disabled ? 'login_enable' : 'login_disable', user_id: login.user_id }); m.close(); PK.toast(login.disabled ? 'Login chalu' : 'Login band kar diya'); PK.show('admin'); }
      catch (x) { fail(x); }
    };
    const del = el.querySelector('[data-del]');
    del.onclick = async () => {
      if (!(await PK.confirm({ title: 'Delete owner login?', html: `Login <b class="font-mono">${esc(login.login_id)}</b> hat jayega (client ka data bana rahega).` }))) return;
      try { await PK.api('admin', { action: 'login_delete', user_id: login.user_id }); m.close(); PK.toast('Login delete ho gaya'); PK.show('admin'); }
      catch (x) { fail(x); }
    };
  }

  /* ---------- Admin Accounts ---------- */
  function adminCreate() {
    const m = PK.modal({ title: 'Naya Admin / Add Admin', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Naam</span><input name="dname" required maxlength="40" class="${PK.cls.input}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Admin ID (email ya username)</span><input name="lid" required autocapitalize="none" class="${PK.cls.input} font-mono" placeholder="name@gmail.com ya pree.admin2"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span><div class="flex gap-2"><input name="pw" required minlength="8" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div></label>
        <p class="text-xs text-slate-500">Naye admin ko bhi sab clients ka poora access milega.</p>
        <p data-err class="text-sm text-red-700 hidden"></p><div data-out></div>
        <button type="submit" class="${PK.cls.btn} w-full bg-ink text-white">Create admin</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    m.el.querySelector('[data-gen]').onclick = () => (f.elements.pw.value = genPassword());
    f.onsubmit = async (e) => {
      e.preventDefault();
      const id = f.elements.lid.value.trim().toLowerCase(), pw = f.elements.pw.value;
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true; err.classList.add('hidden');
      try {
        await PK.api('admin', { action: 'admin_create', login_id: id, password: pw, display_name: f.elements.dname.value.trim() });
        m.el.querySelector('[data-out]').innerHTML = credentialCard(id, pw, { business_name: 'Admin' }); bindCopy(m.el, id, pw, { business_name: 'Admin' });
        btn.textContent = 'Done'; btn.disabled = false;
        f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); };
        PK.toast('Admin ban gaya');
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
    };
  }

  function adminManage(a, total) {
    const m = PK.modal({ title: a.self ? 'Mera admin account' : `Admin – ${a.display_name || a.login_id}`, body: `
      <div class="space-y-4">
        <form data-f="name" class="space-y-2"><div class="text-sm font-bold text-slate-600">Naam (bills par dikhega)</div>
          <div class="flex gap-2"><input name="dname" maxlength="40" class="${PK.cls.input}" value="${esc(a.display_name || '')}"><button class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Save</button></div></form>
        <form data-f="id" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">Admin ID (email ya username)</div>
          <input name="lid" required autocapitalize="none" class="${PK.cls.input} font-mono" value="${esc(a.login_id)}">
          <button class="${PK.cls.btn} w-full bg-slate-100 hover:bg-slate-200">Save new Admin ID</button></form>
        <form data-f="pw" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">${a.self ? 'Mera password badlo' : 'Reset password'}</div>
          <div class="flex gap-2"><input name="pw" minlength="8" required class="${PK.cls.input} font-mono" value="${a.self ? '' : genPassword()}" placeholder="min 8 characters"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div>
          <button class="${PK.cls.btn} w-full bg-ink text-white">Set password</button><div data-out></div></form>
        ${!a.self && total > 1 ? '<div class="pt-3 border-t border-slate-200"><button data-del class="' + PK.cls.btn + ' w-full bg-red-50 text-red-700 hover:bg-red-100">Delete this admin</button></div>' : ''}
        <p data-err class="text-sm text-red-700 hidden"></p>
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]');
    const fail = (x) => { err.textContent = x.message; err.classList.remove('hidden'); };
    const fn = el.querySelector('[data-f="name"]'), fi = el.querySelector('[data-f="id"]'), fp = el.querySelector('[data-f="pw"]');
    fn.onsubmit = async (e) => {
      e.preventDefault();
      try { await PK.api('admin', { action: 'admin_update', user_id: a.user_id, display_name: fn.elements.dname.value.trim() });
        if (a.self) PK.state.profile.display_name = fn.elements.dname.value.trim();
        m.close(); PK.renderChrome(); PK.toast('Naam save ho gaya'); PK.show('admin'); } catch (x) { fail(x); }
    };
    fi.onsubmit = async (e) => {
      e.preventDefault();
      const id = fi.elements.lid.value.trim().toLowerCase();
      try {
        await PK.api('admin', { action: 'admin_rename', user_id: a.user_id, login_id: id });
        m.close();
        if (a.self) { PK.toast(`Admin ID badal gaya — ab "${id}" se login kariye`); setTimeout(() => PK.auth.logout(), 1200); }
        else { PK.toast('Admin ID badal gaya'); PK.show('admin'); }
      } catch (x) { fail(x); }
    };
    el.querySelector('[data-gen]').onclick = () => (fp.elements.pw.value = genPassword());
    fp.onsubmit = async (e) => {
      e.preventDefault(); const pw = fp.elements.pw.value;
      try {
        await PK.api('admin', { action: 'admin_password', user_id: a.user_id, password: pw });
        if (a.self) { m.close(); PK.toast('Aapka password badal gaya'); }
        else { el.querySelector('[data-out]').innerHTML = credentialCard(a.login_id, pw, { business_name: 'Admin' }); bindCopy(el, a.login_id, pw, { business_name: 'Admin' }); PK.toast('Password reset ho gaya'); }
      } catch (x) { fail(x); }
    };
    const del = el.querySelector('[data-del]');
    if (del) del.onclick = async () => {
      if (!(await PK.confirm({ title: 'Delete admin?', html: `Admin <b class="font-mono">${esc(a.login_id)}</b> ka access hamesha ke liye hat jayega.` }))) return;
      try { await PK.api('admin', { action: 'admin_delete', user_id: a.user_id }); m.close(); PK.toast('Admin delete ho gaya'); PK.show('admin'); } catch (x) { fail(x); }
    };
  }

  /* ---------- Your own brand (app_settings) ---------- */
  function brandManager() {
    logoManager({
      title: 'Aapka logo / Your brand', current: PK.state.brand.logo_url, nameField: PK.state.brand.brand_name || 'Pree Khata',
      save: async (url, name) => {
        const patch = { logo_url: url, updated_at: new Date().toISOString() };
        if (name) patch.brand_name = name;
        const rows = await PK.db.run(PK.sb.from('app_settings').update(patch).eq('id', 1).select('id'));
        if (!rows.length) { PK.toast('Save blocked — run supabase/setup.sql first', 'error'); throw new Error('blocked'); }
        Object.assign(PK.state.brand, patch);
        PK.renderChrome();
        PK.toast(url ? 'Aapka logo save ho gaya' : 'Logo hata diya');
      },
    });
  }

  /* ---------- Logo manager ---------- */
  function resizeToDataURL(file, max = 256) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('Sirf image file chuniye (PNG, JPG, SVG, WebP)'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('File padh nahi paye'));
      reader.onload = () => {
        const src = reader.result;
        if (file.type === 'image/svg+xml') { if (src.length > 150000) return reject(new Error('SVG bahut badi hai (150 KB max)')); return resolve(src); }
        const img = new Image();
        img.onerror = () => reject(new Error('Image khul nahi payi'));
        img.onload = () => {
          const s = Math.min(1, max / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, w, h);
          let out = cv.toDataURL('image/png');
          if (out.length > 120000) {
            const cv2 = document.createElement('canvas'); cv2.width = w; cv2.height = h;
            const c2 = cv2.getContext('2d'); c2.fillStyle = '#fff'; c2.fillRect(0, 0, w, h); c2.drawImage(img, 0, 0, w, h);
            out = cv2.toDataURL('image/jpeg', 0.85);
          }
          resolve(out);
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });
  }

  /** opts: { title, current, nameField?, save(url|null, name?) } */
  function logoManager(opts) {
    let pending = opts.current || null;
    const m = PK.modal({ title: opts.title, body: `
      <div class="flex items-center gap-4 mb-4">
        <div data-prev class="w-28 h-28 rounded-2xl border border-dashed border-slate-300 grid place-items-center bg-slate-50 overflow-hidden"></div>
        <div class="text-sm text-slate-600">Bill, WhatsApp header aur E-Way slip par yahi logo dikhega. Square logo best rahega.</div>
      </div>
      ${opts.nameField !== undefined ? `<label class="block mb-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Brand name</span><input data-name maxlength="40" class="${PK.cls.input}" value="${esc(opts.nameField)}"></label>` : ''}
      <label class="block mb-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Upload from computer / phone</span>
        <input type="file" accept="image/*" data-file class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-4 file:py-2.5 file:font-semibold file:text-emerald-800"></label>
      <div class="text-center text-xs text-slate-400 my-2">— ya —</div>
      <label class="block mb-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Image URL (https://…)</span>
        <div class="flex gap-2"><input data-url class="${PK.cls.input}" placeholder="https://example.com/logo.png" value="${esc(opts.current && opts.current.startsWith('https://') ? opts.current : '')}"><button type="button" data-useurl class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Preview</button></div></label>
      <p data-err class="text-sm text-red-700 hidden mb-2"></p>
      <div class="flex flex-wrap gap-2">
        <button data-save class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark flex-1">${opts.current ? 'Update' : 'Save'}</button>
        ${opts.current ? `<button data-remove class="${PK.cls.btn} bg-red-50 text-red-700 hover:bg-red-100">Remove Logo</button>` : ''}
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]'), prev = el.querySelector('[data-prev]');
    const showErr = (t) => { err.textContent = t; err.classList.toggle('hidden', !t); };
    const nameVal = () => { const n = el.querySelector('[data-name]'); return n ? n.value.trim() : undefined; };
    const draw = () => {
      prev.innerHTML = pending ? `<img src="${esc(pending)}" alt="Logo preview" class="max-w-full max-h-full object-contain">` : '<span class="text-xs text-slate-400">No logo</span>';
      const img = prev.querySelector('img'); if (img) img.onerror = () => showErr('Yeh image load nahi hui — URL check kariye');
    };
    draw();
    el.querySelector('[data-file]').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      showErr('');
      try { pending = await resizeToDataURL(file); draw(); } catch (x) { showErr(x.message); }
    };
    el.querySelector('[data-useurl]').onclick = () => {
      const v = el.querySelector('[data-url]').value.trim();
      if (!/^https:\/\/\S+$/i.test(v)) return showErr('URL https:// se shuru hona chahiye');
      showErr(''); pending = v; draw();
    };
    el.querySelector('[data-save]').onclick = async (e) => {
      if (!pending && opts.nameField === undefined) return showErr('Pehle image upload kariye ya URL daaliye');
      e.target.disabled = true;
      try { await opts.save(pending, nameVal()); m.close(); PK.show('admin'); }
      catch (x) { e.target.disabled = false; }
    };
    const rm = el.querySelector('[data-remove]');
    if (rm) rm.onclick = async () => {
      rm.disabled = true;
      try { await opts.save(null, nameVal()); m.close(); PK.show('admin'); }
      catch (x) { rm.disabled = false; }
    };
  }
})(window.PK);
