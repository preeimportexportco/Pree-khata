/* =====================================================================
   Pree Khata — doctor.js  (v9)
   1. Error catcher (every user): JavaScript errors, failed scripts, security (CSP) blocks and red error
      messages are sent to the Doctor's error log — grouped, max a few per page, no passwords / tokens.
   2. Super Admin → "Doctor" tab: full checkup of Security · Database · Server · Data · Logins · this device,
      health score 0–100, one-click safe repairs, "Repair all safe", error log, history, report download.
   Repairs never change bills, stock, parties, payments or wallet money.
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (PK.u && PK.u.esc) || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const D = (PK.doctor = { last: null, runs: null });
  const API = () => `${PK.API_BASE || '/api'}/doctor`;
  const web = /^https?:$/.test(location.protocol);

  /* =================== 1. Error catcher =================== */
  const CAP = { q: [], sent: 0, seen: new Map(), local: [], timer: null };
  const IGNORE = /ResizeObserver loop|^Script error\.?$|chrome-extension:|moz-extension:|safari-(web-)?extension:|Non-Error promise rejection captured|AbortError|user aborted|Load failed$|NotAllowedError: play\(\)/i;
  const pageName = () => `${location.pathname}${PK.state && PK.state.view ? `#${PK.state.view}` : ''}`.slice(0, 120);
  function capture(source, message, detail = '') {
    const msg = String(message || '').trim().slice(0, 400);
    if (!msg || IGNORE.test(msg) || IGNORE.test(String(detail || ''))) return;
    const k = `${source}|${msg}`, n = (CAP.seen.get(k) || 0) + 1;
    CAP.seen.set(k, n);
    CAP.local.push({ source, message: msg, at: Date.now() }); if (CAP.local.length > 50) CAP.local.shift();
    if (!web || n > 3 || CAP.sent + CAP.q.length >= 30) return;      // same error: max 3 reports per page load (the server counts)
    CAP.q.push({ source, message: msg, detail: String(detail || '').slice(0, 1500), page: pageName(), build: String(window.PK_BUILD || '') });
    if (!CAP.timer) CAP.timer = setTimeout(flush, 3000);
  }
  async function flush() {
    CAP.timer = null;
    if (!CAP.q.length) return;
    const items = CAP.q.splice(0, 10); CAP.sent += items.length;
    const tok = PK.state && PK.state.session && PK.state.session.access_token;
    try {
      await fetch(API(), { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify({ action: 'report', items }) });
    } catch (e) { /* offline — never retried in a loop */ }
    if (CAP.q.length && !CAP.timer) CAP.timer = setTimeout(flush, 3000);
  }
  D.capture = capture;
  D.localErrors = () => CAP.local.slice();
  window.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== window && t.tagName) {                     // a file did not load (images are ignored — they have a fallback)
      if (t.tagName === 'SCRIPT' || (t.tagName === 'LINK' && t.rel === 'stylesheet')) capture('browser', `File load nahi hui: ${String(t.src || t.href || '').replace(location.origin, '').slice(0, 160)}`, '');
      return;
    }
    capture('browser', e.message || 'Error', (e.error && e.error.stack) || `${e.filename || ''}:${e.lineno || ''}:${e.colno || ''}`);
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason || {};
    capture('browser', r.message || String(r), r.stack || '');
  });
  document.addEventListener('securitypolicyviolation', (e) => {
    capture('csp', `Security ne roka: ${e.violatedDirective} → ${String(e.blockedURI || 'inline').slice(0, 120)}`, `${e.sourceFile || ''}:${e.lineNumber || ''}`);
  });
  if (typeof PK.toast === 'function') {                        // red error messages shown to a user
    const t0 = PK.toast;
    PK.toast = function (msg, type) { if (type === 'error') capture('app', msg, ''); return t0.apply(this, arguments); };
  }
  window.addEventListener('pagehide', () => { if (CAP.q.length) flush(); });

  /* =================== 2. Helpers =================== */
  const cls = () => PK.cls || { card: 'bg-white rounded-2xl border border-slate-200', btn: 'px-4 h-11 rounded-xl font-semibold', btnSm: 'px-3 h-9 rounded-lg text-sm font-semibold' };
  const nf = (n) => Number(n || 0).toLocaleString('en-IN');
  const ago = (t) => {
    const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
    return s < 60 ? 'abhi' : s < 3600 ? `${Math.floor(s / 60)} min pehle` : s < 86400 ? `${Math.floor(s / 3600)} ghante pehle` : `${Math.floor(s / 86400)} din pehle`;
  };
  const when = (t) => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  const CATS = [
    ['security', 'Suraksha (Security)', 'Logins, data access, keys aur permissions'],
    ['database', 'Database & Updates', 'SQL updates, zaroori tables / functions, size'],
    ['server', 'Server, API & Keys', 'Vercel keys, Gemini, email, E-Way Bill, speed'],
    ['data', 'Data jaanch (Wallet · Stock)', 'Sirf report — paise / stock Doctor nahi badalta'],
    ['logins', 'Logins, Devices & Errors', 'Online devices, purane logins, errors'],
    ['device', 'Yeh device (phone / laptop)', 'Browser, mic, Hindi voice, cache, internet'],
  ];
  const ICON = {
    ok: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="m5 12 5 5 9-10"/></svg>',
    warn: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><path d="M12 5v9M12 19.5v.01"/></svg>',
    fail: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><path d="M12 11v8M12 5v.01"/></svg>',
  };
  const TONE = { ok: 'bg-emerald-100 text-emerald-700', warn: 'bg-amber-100 text-amber-700', fail: 'bg-red-100 text-red-700', info: 'bg-slate-100 text-slate-500' };
  const ORDER = { fail: 0, warn: 1, info: 2, ok: 3 };

  /** 0–100. A critical problem costs more than a small one. */
  D.score = (checks) => {
    let s = 100;
    for (const c of checks) {
      if (c.status === 'fail') s -= c.sev >= 3 ? 18 : c.sev === 2 ? 12 : 8;
      else if (c.status === 'warn') s -= 4;
    }
    return Math.max(0, Math.min(100, Math.round(s)));
  };
  const scoreText = (s) => (s >= 90 ? ['Bilkul swasth', 'text-emerald-700', '#059669'] : s >= 70 ? ['Thoda dhyan dijiye', 'text-amber-700', '#d97706'] : s >= 40 ? ['Ilaaj chahiye', 'text-orange-700', '#ea580c'] : ['Turant ilaaj kariye', 'text-red-700', '#dc2626']);

  /* =================== 3. This device =================== */
  const LOCAL_FIX = {
    reload_latest: { label: 'Naya version load', run: async () => { try { sessionStorage.removeItem('pk.reload'); } catch (e) { /* ignore */ } location.replace(`${location.pathname}?v=${Date.now()}${location.hash}`); return 'Reload…'; } },
    clear_device: { label: 'Is device ka cache saaf', run: async () => {
      let n = 0;
      const KEEP = /^(pk\.device|pk\.devlabel|pk-speak-off.*)$/;          // device name + mute choice stay
      try { for (const k of Object.keys(localStorage)) if (/^pk/.test(k) && !KEEP.test(k)) { localStorage.removeItem(k); n++; } } catch (e) { /* storage blocked */ }
      try { if (window.caches) for (const k of await caches.keys()) { await caches.delete(k); n++; } } catch (e) { /* ignore */ }
      if (PK.cache && PK.cache.dirty) PK.cache.dirty();
      return `${n} purani cheezein saaf — data dobara load hoga`;
    } },
    unregister_sw: { label: 'Purana offline worker hatao', run: async () => {
      let n = 0;
      try { for (const r of await navigator.serviceWorker.getRegistrations()) { if (/\/sw\.js(\?|$)/.test(((r.active || r.waiting || r.installing) || {}).scriptURL || '')) continue; await r.unregister(); n++; } } catch (e) { /* ignore */ }
      return `${n} worker hataye — page refresh kariye`;
    } },
  };

  async function deviceChecks(ping) {
    const out = [];
    const add = (id, title, status, detail = '', more = {}) => out.push({ cat: 'device', id, title, status, detail: String(detail || ''), local: true, ...more });
    const secure = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    add('https', 'Secure connection (HTTPS)', secure ? 'ok' : 'fail', secure ? 'Data encrypted jaata hai' : `${location.protocol} — sirf https:// se kholiye`, secure ? {} : { sev: 3 });

    if (web) {
      // security headers actually sent by Vercel
      try {
        const r = await withTimeout(fetch(`${location.pathname}?pk-doctor=${Date.now()}`, { cache: 'no-store' }), 8000);
        const h = (n) => r.headers.get(n) || '';
        const miss = [['content-security-policy', 'CSP'], ['strict-transport-security', 'HSTS'], ['x-frame-options', 'Frame-block'], ['x-content-type-options', 'nosniff'], ['referrer-policy', 'Referrer'], ['permissions-policy', 'Permissions']].filter(([k]) => !h(k)).map(([, l]) => l);
        const csp = h('content-security-policy');
        const weak = csp && /script-src[^;]*('unsafe-inline'|'unsafe-eval'|\*)/.test(csp);
        add('headers', 'Security headers (website)', miss.length ? (miss.includes('CSP') ? 'fail' : 'warn') : weak ? 'warn' : 'ok',
          miss.length ? `Missing: ${miss.join(', ')}` : weak ? 'CSP mein unsafe script allowed hai' : 'CSP · HSTS · clickjacking block · nosniff — sab ON',
          miss.length ? { sev: 2, howto: 'GitHub mein vercel.json (root folder) upload kariye → Vercel Redeploy' } : {});
      } catch (e) { add('headers', 'Security headers (website)', 'warn', `Check nahi ho paya (${e.message})`); }
      // secrets in public files
      try {
        const txt = await withTimeout(fetch(`config.js?pk-doctor=${Date.now()}`, { cache: 'no-store' }).then((r) => r.text()), 8000);
        const bad = [];
        if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(txt)) bad.push('Supabase SECRET key');
        if (/AIza[0-9A-Za-z_-]{30,}/.test(txt)) bad.push('Google / Gemini key');
        for (const t of txt.match(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g) || []) {
          try { const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); if (p.role === 'service_role') bad.push('service_role key'); } catch (e) { /* not a JWT */ }
        }
        if (/GMAIL_APP_PASSWORD\s*[:=]\s*['"][a-z ]{12,}/i.test(txt)) bad.push('Gmail password');
        add('secrets', 'Secret keys public file mein nahi', bad.length ? 'fail' : 'ok', bad.length ? `config.js mein ${bad.join(', ')} hai — koi bhi dekh sakta hai!` : 'config.js mein sirf public (publishable) key hai',
          bad.length ? { sev: 3, howto: 'Turant: Supabase / Google mein woh key badal (rotate) kariye, config.js se hataiye, nayi key sirf Vercel Environment Variables mein daaliye' } : {});
      } catch (e) { add('secrets', 'Secret keys public file mein nahi', 'warn', `Check nahi ho paya (${e.message})`); }
      // setup files must not be downloadable
      try {
        const open = [];
        for (const f of ['supabase/setup.sql', 'README.md', '.env']) {
          const r = await withTimeout(fetch(`${f}?pk-doctor=${Date.now()}`, { method: 'HEAD', cache: 'no-store' }), 6000);
          if (r.ok && !/text\/html/.test(r.headers.get('content-type') || '')) open.push(f);
        }
        add('files', 'Setup files website par chhupe hain', open.length ? 'warn' : 'ok', open.length ? `Koi bhi download kar sakta hai: ${open.join(', ')}` : 'SQL / README public nahi',
          open.length ? { howto: 'GitHub mein .vercelignore file (root folder) upload kariye → Redeploy' } : {});
      } catch (e) { /* offline */ }
    }
    const ext = [...document.scripts].map((s) => s.src).filter((u) => u && new URL(u, location.href).origin !== location.origin);
    add('scripts', 'Bahar ki scripts', ext.length ? 'warn' : 'ok', ext.length ? ext.map((u) => new URL(u).host).join(', ') : 'Sab code isi website se aata hai', ext.length ? { howto: 'index.html purana hai — v9 index.html upload kariye' } : {});

    // version · clock · speed
    if (ping && ping.v) {
      const b = String(window.PK_BUILD || '?');
      add('build', 'App version', b === ping.v.build ? 'ok' : 'warn', b === ping.v.build ? `Build ${b} (server bhi ${ping.v.build})` : `Is device par build ${b}, server par ${ping.v.build} — purana page cache mein hai`,
        b === ping.v.build ? {} : { fix: 'reload_latest', safe: false });
      const skew = Math.round((Date.now() - ping.ms / 2 - ping.v.time) / 1000);
      add('clock', 'Device ki ghadi (time)', Math.abs(skew) > 120 ? 'warn' : 'ok', Math.abs(skew) > 120 ? `${nf(Math.abs(skew))} second ${skew > 0 ? 'aage' : 'peeche'} — login baar-baar expire ho sakta hai` : 'Sahi',
        Math.abs(skew) > 120 ? { howto: 'Phone / laptop Settings → Date & time → "Automatic" ON' } : {});
      add('api_speed', 'Server (API) speed', ping.ms > 2500 ? 'warn' : 'ok', `${nf(ping.ms)} ms`, ping.ms > 2500 ? { howto: 'Internet dheema hai ya Vercel function so raha tha — dobara checkup kariye' } : {});
    } else add('api_speed', 'Server (API) speed', 'fail', `Server se jawab nahi (${(ping && ping.e && ping.e.message) || 'offline'})`, { sev: 2, howto: 'api folder Vercel par deploy hai? Internet check kariye' });
    if (PK.sb) {
      const t = Date.now();
      try {
        const { error } = await withTimeout(PK.sb.from('app_settings').select('id').limit(1), 9000);
        const ms = Date.now() - t;
        add('sb_speed', 'Database se seedha connection', error ? 'fail' : ms > 2000 ? 'warn' : 'ok', error ? error.message : `${nf(ms)} ms`, error ? { sev: 2 } : {});
      } catch (e) { add('sb_speed', 'Database se seedha connection', 'fail', e.message === 'timeout' ? '9 second mein jawab nahi' : e.message, { sev: 2, howto: 'Supabase project paused to nahi? supabase.com → project → Restore' }); }
    }
    const cn = navigator.connection || {};
    add('online', 'Internet', navigator.onLine === false ? 'fail' : 'ok', navigator.onLine === false ? 'Offline' : `Online${cn.effectiveType ? ` · ${cn.effectiveType}` : ''}${cn.downlink ? ` · ~${cn.downlink} Mbps` : ''}`);

    // storage
    let st = true; try { localStorage.setItem('pk-doctor-t', '1'); localStorage.removeItem('pk-doctor-t'); } catch (e) { st = false; }
    let est = ''; try { if (navigator.storage && navigator.storage.estimate) { const q = await navigator.storage.estimate(); est = ` · ${(q.usage / 1048576).toFixed(1)} MB use`; } } catch (e) { /* ignore */ }
    add('storage', 'Browser storage', st ? 'ok' : 'warn', st ? `Kaam kar raha hai${est}` : 'Band hai (private / incognito mode?) — device naam aur settings yaad nahi rahenge');

    // mic + voice
    const micOk = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    let perm = '';
    try { if (navigator.permissions) perm = (await navigator.permissions.query({ name: 'microphone' })).state; } catch (e) { perm = ''; }
    add('mic', 'Microphone (voice bill)', !micOk ? 'warn' : perm === 'denied' ? 'fail' : 'ok', !micOk ? 'Yeh browser voice recording support nahi karta — Chrome use kariye' : perm === 'denied' ? 'Mic BLOCK hai is website ke liye' : perm === 'granted' ? 'Allowed' : 'Support hai (pehli baar mic dabane par permission poochega)',
      perm === 'denied' ? { sev: 1, howto: 'Address bar mein 🔒 icon → Microphone → Allow → page refresh' } : {});
    let hi = false, any = false;
    if (window.speechSynthesis) {
      let vs = speechSynthesis.getVoices();
      if (!vs.length) { await new Promise((r) => { const t = setTimeout(r, 1200); try { speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); r(); }, { once: true }); } catch (e) { r(); } }); vs = speechSynthesis.getVoices(); }
      any = vs.length > 0; hi = vs.some((v) => /^hi/i.test(v.lang));
    }
    add('voice', 'Hindi awaaz (AI Speaking)', !window.speechSynthesis ? 'warn' : hi ? 'ok' : 'warn', !window.speechSynthesis ? 'Browser bolna support nahi karta' : hi ? 'Hindi voice maujood hai' : any ? 'Hindi voice nahi mili — English awaaz mein bolega' : 'Koi voice nahi mili',
      !hi && window.speechSynthesis ? { howto: 'Android: Settings → Google Text-to-speech → Hindi install. Windows: Settings → Time & language → Speech → Hindi add' } : {});

    // cache / workers / errors
    const ci = PK.cache && PK.cache.info ? PK.cache.info() : null;
    add('cache', 'App data cache', 'info', ci ? `${ci.fresh ? 'Taaza' : 'Refresh hoga'} · ${nf(ci.hits)} baar cache se tez load` : 'Login ke baad banega', { fix: 'clear_device', safe: false });
    try {
      const regs = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
      const own = (r) => /\/sw\.js(\?|$)/.test(((r.active || r.waiting || r.installing) || {}).scriptURL || '');
      const other = regs.filter((r) => !own(r));
      if (other.length) add('sw', 'Purana offline worker', 'warn', `${other.length} anjaan service worker laga hai — purana page dikha sakta hai`, { fix: 'unregister_sw', safe: true });
      add('app', 'App (install)', 'info', `${PK.pwa && PK.pwa.installed() ? 'Installed app mein khula hai' : 'Browser mein khula hai'} · app worker ${regs.some(own) ? 'ON' : 'abhi nahi'}`);
    } catch (e) { /* not allowed */ }
    const le = CAP.local.length;
    add('errors_here', 'Is device par errors (abhi tak)', le ? 'warn' : 'ok', le ? `${le} error — sabse naya: ${CAP.local[le - 1].message.slice(0, 90)}` : 'Koi nahi');
    return out;
  }

  /* =================== 4. Checkup =================== */
  D.ping = async () => {
    const t = Date.now();
    try {
      const r = await withTimeout(fetch(API(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"ping"}', cache: 'no-store' }), 9000);
      const j = await r.json();
      if (!r.ok) throw new Error(r.status === 404 ? 'api/doctor.js deploy nahi hua' : j.error || `HTTP ${r.status}`);
      return { v: j, ms: Date.now() - t };
    } catch (e) { return { e, ms: Date.now() - t }; }
  };
  /** Full checkup = server checks + this device. onStep(text) shows progress. */
  D.run = async (onStep = () => {}) => {
    onStep('Server aur database check ho raha hai…');
    const srvP = PK.api('doctor', { action: 'scan' }).then((v) => ({ v }), (e) => ({ e }));
    const ping = await D.ping();
    onStep('Yeh device check ho raha hai…');
    const dev = await deviceChecks(ping);
    const srv = await srvP;
    let checks = [];
    if (srv.e) checks.push({ cat: 'server', id: 'doctor_api', title: 'Doctor server', status: 'fail', sev: 3, detail: /404|not found/i.test(srv.e.message) ? 'api/doctor.js deploy nahi hua' : srv.e.message, howto: 'api/doctor.js aur api/_lib/common.js upload karke Vercel Redeploy; phir supabase/v9-upgrade.sql chalaiye' });
    else checks = srv.v.checks || [];
    checks = checks.concat(dev);
    const score = D.score(checks);
    D.last = { at: Date.now(), checks, score, raw: srv.v ? srv.v.raw : null };
    const probs = checks.filter((c) => c.status === 'fail' || c.status === 'warn');
    await PK.api('doctor', { action: 'save_run', score, fails: checks.filter((c) => c.status === 'fail').length, warns: checks.filter((c) => c.status === 'warn').length, problems: probs }).catch(() => {});
    setBadge();
    return D.last;
  };
  /** Light background check when the Super Admin opens the panel (once per login). */
  D.quick = async () => {
    if (D.last || D._quick) return D._quick;
    D._quick = PK.api('doctor', { action: 'scan', quick: true }).then((r) => { D.quickResult = r.checks || []; setBadge(); return r; }).catch(() => null);
    return D._quick;
  };
  function problems() { const c = D.last ? D.last.checks : (D.quickResult || []); return { fail: c.filter((x) => x.status === 'fail').length, warn: c.filter((x) => x.status === 'warn').length }; }
  function setBadge() {
    const p = problems();
    const tab = document.getElementById('adt-doctor');
    if (tab) {
      let b = tab.querySelector('[data-doc-badge]');
      if (!p.fail) { if (b) b.remove(); } else {
        if (!b) { b = document.createElement('span'); b.dataset.docBadge = '1'; b.className = 'min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs grid place-items-center'; tab.appendChild(b); }
        b.textContent = String(p.fail); b.title = `${p.fail} problem`;
      }
    }
    const al = document.getElementById('ad-doctor-alert');
    if (al) al.innerHTML = p.fail ? `<button type="button" data-go-doctor class="w-full text-left rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-3"><span class="w-8 h-8 rounded-full bg-red-100 grid place-items-center flex-none">${ICON.fail}</span><span class="flex-1"><b>Doctor ne ${p.fail} problem paayi</b>${p.warn ? ` · ${p.warn} warning` : ''} — dekhne aur repair karne ke liye dabaiye</span><span class="font-bold">→</span></button>` : '';
    const go = al && al.querySelector('[data-go-doctor]');
    if (go) go.onclick = () => { const t = document.getElementById('adt-doctor'); if (t) t.click(); };
  }
  D.setBadge = setBadge;

  async function doFix(c) {
    if (c.local) { const f = LOCAL_FIX[c.fix]; return { label: f.label, msg: await f.run() }; }
    const r = await PK.api('doctor', { action: 'repair', fix: c.fix });
    return { label: r.label, msg: `${nf(r.changed)} change${(r.skipped || []).length ? ` · ${r.skipped.length} skip` : ''}` };
  }

  /* =================== 5. Doctor tab UI =================== */
  D.mount = (box) => {
    if (!box) return;
    const C = cls();
    box.innerHTML = `<div class="space-y-3">
      <section class="${C.card} p-4 sm:p-5" aria-label="Health score">
        <div class="flex flex-wrap items-center gap-4">
          <div data-ring class="flex-none"></div>
          <div class="flex-1 min-w-[200px]">
            <div class="flex items-center gap-2"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 3v6a5 5 0 0 0 10 0V3M5 3H3M15 3h2M10 14v2a5 5 0 0 0 10 0v-3"/><circle cx="20" cy="11" r="2"/></svg><h3 class="font-head text-2xl font-extrabold leading-none">Portal Doctor</h3></div>
            <p data-status class="text-sm text-slate-600 mt-1">Checkup, troubleshoot aur repair — ek click mein.</p>
            <div data-chips class="flex flex-wrap gap-1.5 mt-2"></div>
          </div>
          <div class="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:flex-wrap">
            <button type="button" data-run class="${C.btn} bg-wa text-white hover:bg-wa-dark col-span-2 whitespace-nowrap">Full Checkup</button>
            <button type="button" data-fixall class="${C.btn} bg-emerald-600 text-white hover:bg-emerald-700 hidden whitespace-nowrap"></button>
            <button type="button" data-report class="${C.btn} bg-white border border-slate-300 hover:bg-slate-50 hidden whitespace-nowrap">Report</button>
          </div>
        </div>
        <div data-progress class="hidden mt-3 text-sm text-slate-600 flex items-center gap-2"><span class="pk-dots"><i></i><i></i><i></i></span><span data-ptext></span></div>
      </section>
      <label class="flex items-center gap-2 text-sm font-semibold text-slate-600 px-1 cursor-pointer select-none w-fit"><input type="checkbox" data-onlyprob class="w-4 h-4"> Sirf problems dikhao</label>
      <div data-cats class="space-y-3"></div>
      <details class="pk-sub rounded-2xl border border-slate-200 bg-white" data-tools>
        <summary class="flex items-center gap-3 px-4 py-3 cursor-pointer select-none min-h-[52px]"><span class="flex-1"><span class="block font-head text-lg font-bold leading-tight">Tools (manual repair)</span><span class="block text-xs text-slate-500">Jab kuch atka lage — sab safe hain, data delete nahi hota</span></span><svg class="pk-chev flex-none text-slate-400 transition-transform" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></summary>
        <div class="px-3 pb-4 sm:px-4 grid sm:grid-cols-2 gap-2" data-toolbox></div>
      </details>
      <details class="pk-sub rounded-2xl border border-slate-200 bg-white" data-errsec>
        <summary class="flex items-center gap-3 px-4 py-3 cursor-pointer select-none min-h-[52px]"><span class="flex-1"><span class="block font-head text-lg font-bold leading-tight">Error log <span data-errcount></span></span><span class="block text-xs text-slate-500">Har client / staff ke phone-laptop aur server ke errors — kaun, kahan, kab</span></span><svg class="pk-chev flex-none text-slate-400 transition-transform" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></summary>
        <div class="px-3 pb-4 sm:px-4" data-errbox><p class="text-sm text-slate-400 py-4 text-center">Kholne par load hoga…</p></div>
      </details>
      <details class="pk-sub rounded-2xl border border-slate-200 bg-white" data-histsec>
        <summary class="flex items-center gap-3 px-4 py-3 cursor-pointer select-none min-h-[52px]"><span class="flex-1"><span class="block font-head text-lg font-bold leading-tight">Checkup history</span><span class="block text-xs text-slate-500">Pichhle checkups ka score</span></span><svg class="pk-chev flex-none text-slate-400 transition-transform" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></summary>
        <div class="px-3 pb-4 sm:px-4" data-histbox></div>
      </details>
    </div>`;
    const $ = (s) => box.querySelector(s);
    let onlyProb = false, busy = false;

    const ring = (score) => {
      const [, , col] = scoreText(score), r = 34, c = 2 * Math.PI * r;
      return `<svg width="92" height="92" viewBox="0 0 92 92" role="img" aria-label="Health score ${score} / 100"><circle cx="46" cy="46" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="9"/>
        <circle cx="46" cy="46" r="${r}" fill="none" stroke="${col}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(c * score / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 46 46)"/>
        <text x="46" y="50" text-anchor="middle" font-size="24" font-weight="800" fill="${col}" font-family="inherit">${score}</text><text x="46" y="66" text-anchor="middle" font-size="10" fill="#64748b" font-family="inherit">/ 100</text></svg>`;
    };
    const chip = (st, n, label) => (n ? `<span class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${TONE[st]}">${ICON[st].replace(/16/g, '12')}${nf(n)} ${label}</span>` : '');
    const row = (c) => `<li class="flex items-start gap-3 py-2.5 border-b border-slate-100 last:border-0" data-check="${esc(c.id)}">
        <span class="w-7 h-7 rounded-full grid place-items-center flex-none mt-0.5 ${TONE[c.status]}" aria-label="${c.status}">${ICON[c.status]}</span>
        <div class="flex-1 min-w-0"><div class="font-semibold leading-snug">${esc(c.title)}</div>
          ${c.detail ? `<div class="text-sm text-slate-600 break-words">${esc(c.detail)}</div>` : ''}
          ${c.howto && c.status !== 'ok' ? `<div class="text-xs text-slate-500 mt-1"><b>Kya karein:</b> ${esc(c.howto)}</div>` : ''}</div>
        ${c.fix && c.status !== 'ok' ? `<button type="button" data-fix="${esc(c.id)}" class="${C.btnSm} flex-none ${c.status === 'info' ? 'bg-slate-100 hover:bg-slate-200' : 'bg-emerald-600 text-white hover:bg-emerald-700'}">${c.local ? esc((LOCAL_FIX[c.fix] || {}).label || 'Repair') : 'Repair'}</button>` : ''}
      </li>`;

    function paint() {
      const L = D.last;
      if (!L) { $('[data-ring]').innerHTML = ring(0).replace(/>0</, '>–<'); return; }
      const checks = L.checks, [txt, tcls] = scoreText(L.score);
      const n = (st) => checks.filter((c) => c.status === st).length;
      $('[data-ring]').innerHTML = ring(L.score);
      $('[data-status]').innerHTML = `<b class="${tcls}">${txt}</b> · checkup ${esc(ago(L.at))} (${esc(when(L.at))})`;
      $('[data-chips]').innerHTML = chip('fail', n('fail'), 'problem') + chip('warn', n('warn'), 'warning') + chip('ok', n('ok'), 'theek');
      const safe = [...new Map(checks.filter((c) => c.fix && c.safe && c.status !== 'ok').map((c) => [c.fix, c])).values()];
      const fa = $('[data-fixall]');
      fa.classList.toggle('hidden', !safe.length); fa.innerHTML = `<span class="sm:hidden">Repair all</span><span class="hidden sm:inline">Sab safe repair kariye</span> (${safe.length})`;
      $('[data-report]').classList.remove('hidden');
      $('[data-cats]').innerHTML = CATS.map(([id, title, hint]) => {
        let list = checks.filter((c) => c.cat === id).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
        if (onlyProb) list = list.filter((c) => c.status === 'fail' || c.status === 'warn');
        if (!list.length) return '';
        const f = list.filter((c) => c.status === 'fail').length, w = list.filter((c) => c.status === 'warn').length;
        return `<details class="pk-sub rounded-2xl border ${f ? 'border-red-200' : w ? 'border-amber-200' : 'border-slate-200'} bg-white" data-cat="${id}" ${f || w ? 'open' : ''}>
          <summary class="flex items-center gap-3 px-4 py-3 cursor-pointer select-none min-h-[52px]"><span class="w-8 h-8 rounded-full grid place-items-center flex-none ${TONE[f ? 'fail' : w ? 'warn' : 'ok']}">${ICON[f ? 'fail' : w ? 'warn' : 'ok']}</span>
            <span class="flex-1 min-w-0"><span class="block font-head text-lg font-bold leading-tight">${title}</span><span class="block text-xs text-slate-500">${f ? `${f} problem · ` : ''}${w ? `${w} warning · ` : ''}${hint}</span></span>
            <svg class="pk-chev flex-none text-slate-400 transition-transform" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg></summary>
          <ul class="px-3 pb-2 sm:px-4">${list.map(row).join('')}</ul></details>`;
      }).join('') || `<div class="${C.card} p-6 text-center text-emerald-700 font-semibold">Koi problem nahi 🎉</div>`;
      box.querySelectorAll('[data-fix]').forEach((b) => (b.onclick = () => fixOne(checks.find((c) => c.id === b.dataset.fix && c.fix), b)));
      setBadge();
    }

    const progress = (t) => { const p = $('[data-progress]'); p.classList.toggle('hidden', !t); $('[data-ptext]').textContent = t || ''; };
    async function run() {
      if (busy) return; busy = true;
      const b = $('[data-run]'); b.disabled = true; b.textContent = 'Checkup chal raha hai…';
      try { await D.run(progress); paint(); loadErrors(); loadHistory(); }
      catch (e) { PK.toast(e.message, 'error'); }
      finally { busy = false; progress(''); b.disabled = false; b.textContent = 'Full Checkup'; }
    }
    async function fixOne(c, btn) {
      if (!c || busy) return;
      if (c.confirm && !(await PK.confirm({ title: 'Repair pakka?', html: esc(c.confirm), okLabel: 'Haan, repair kariye', danger: true }))) return;
      busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Repair…'; }
      try { const r = await doFix(c); PK.toast(`✓ ${r.label} — ${r.msg}`); }
      catch (e) { PK.toast(`Repair nahi hua: ${e.message}`, 'error'); }
      finally { busy = false; }
      if (!c.local || c.fix !== 'reload_latest') run();
    }
    async function fixAll() {
      if (busy || !D.last) return;
      const safe = [...new Map(D.last.checks.filter((c) => c.fix && c.safe && c.status !== 'ok').map((c) => [c.fix, c])).values()];
      if (!safe.length) return;
      if (!(await PK.confirm({ title: 'Sab safe repair', html: `Yeh ${safe.length} repair honge:<ul class="list-disc pl-5 mt-2">${safe.map((c) => `<li>${esc(c.title)}</li>`).join('')}</ul><p class="mt-2 text-slate-500">Bills, stock, parties aur wallet ke paise nahi badlenge.</p>`, okLabel: 'Haan, repair kariye', danger: false }))) return;
      busy = true; const done = [], bad = [];
      for (let i = 0; i < safe.length; i++) {
        progress(`Repair ${i + 1}/${safe.length}: ${safe[i].title}…`);
        try { await doFix(safe[i]); done.push(safe[i].title); } catch (e) { bad.push(`${safe[i].title}: ${e.message}`); }
      }
      busy = false; progress('');
      PK.toast(bad.length ? `${done.length} repair hue · ${bad.length} nahi: ${bad[0]}` : `✓ ${done.length} repair ho gaye`, bad.length ? 'warn' : 'ok');
      run();
    }

    function report() {
      const L = D.last; if (!L) return;
      const lines = [`Pree Bolta Sunta Khata — Doctor report`, `Time: ${new Date(L.at).toLocaleString('en-IN')}`, `Score: ${L.score}/100 (${scoreText(L.score)[0]})`, `Build: ${window.PK_BUILD || '?'} · ${navigator.userAgent}`, ''];
      for (const [id, title] of CATS) {
        const list = L.checks.filter((c) => c.cat === id); if (!list.length) continue;
        lines.push(`== ${title} ==`);
        for (const c of list.sort((a, b) => ORDER[a.status] - ORDER[b.status])) lines.push(`[${c.status.toUpperCase()}] ${c.title}${c.detail ? ` — ${c.detail}` : ''}${c.howto && c.status !== 'ok' ? `\n        Kya karein: ${c.howto}` : ''}`);
        lines.push('');
      }
      const text = lines.join('\n');
      const m = PK.modal({ title: 'Doctor report', wide: true, body: `<textarea readonly class="w-full h-72 font-mono text-xs border border-slate-200 rounded-xl p-3">${esc(text)}</textarea>
        <div class="flex flex-wrap gap-2 mt-3"><button data-copy class="${C.btn} bg-wa text-white hover:bg-wa-dark">Copy</button><button data-dl class="${C.btn} bg-white border border-slate-300">Download .txt</button></div>` });
      m.el.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(text); PK.toast('Report copy ho gaya'); } catch (e) { m.el.querySelector('textarea').select(); document.execCommand('copy'); PK.toast('Report copy ho gaya'); } };
      m.el.querySelector('[data-dl]').onclick = () => {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
        a.download = `pree-khata-doctor-${new Date().toISOString().slice(0, 10)}.txt`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      };
    }

    /* tools */
    const TOOLS = [
      ['reload_schema', 'Database cache refresh', 'Naya SQL chalane ke baad "column not found" aaye to', false],
      ['analyze', 'Database speed-up', 'Bills / stock dheere khulein to', false],
      ['expire_idle_sessions', 'Purane devices logout', '12 ghante se band devices', false],
      ['purge_expired', 'Purane codes saaf', 'Expire ho chuke OTP / trusted devices / 60 din purane errors', false],
      ['clear_device', 'Is device ka cache saaf', 'Sirf is phone / laptop par purana data dikhe to', true],
      ['reload_latest', 'Naya version load', 'Naya deploy kiya par purana page dikh raha ho', true],
    ];
    $('[data-toolbox]').innerHTML = TOOLS.map(([id, t, h, local]) => `<button type="button" data-tool="${id}" data-local="${local ? 1 : ''}" class="text-left rounded-xl border border-slate-200 hover:bg-slate-50 px-3 py-2.5 min-h-[56px]"><span class="block font-semibold">${esc(t)}</span><span class="block text-xs text-slate-500">${esc(h)}</span></button>`).join('');
    box.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => fixOne({ id: b.dataset.tool, fix: b.dataset.tool, local: !!b.dataset.local, title: b.textContent }, null)));

    /* error log */
    let errs = [];
    async function loadErrors() {
      const eb = $('[data-errbox]');
      try { errs = (await PK.api('doctor', { action: 'errors' })).errors || []; }
      catch (e) { eb.innerHTML = `<p class="text-sm text-red-700 py-3">${esc(e.message)}</p>`; return; }
      $('[data-errcount]').innerHTML = errs.length ? `<span class="ml-1 align-middle inline-grid place-items-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs">${nf(errs.length)}</span>` : '';
      const SRC = { server: ['red', 'Server'], browser: ['amber', 'Browser'], csp: ['violet', 'Security block'], app: ['gray', 'User ko dikha'] };
      eb.innerHTML = errs.length ? `<div class="flex justify-end mb-2"><button type="button" data-errclear class="${C.btnSm} bg-white border border-slate-300">Sab solved (clear)</button></div>
        <ul class="divide-y divide-slate-100">${errs.map((r) => { const [tone, lab] = SRC[r.source] || SRC.browser; return `<li class="py-2.5 flex items-start gap-3">
          <div class="flex-1 min-w-0"><div class="flex flex-wrap items-center gap-1.5">${PK.badge ? PK.badge(tone, lab) : esc(lab)}<span class="text-xs font-bold text-slate-500">${nf(r.hits)}×</span><span class="text-xs text-slate-500">${esc(ago(r.last_at))}</span></div>
            <div class="font-semibold text-sm mt-1 break-words">${esc(r.message)}</div>
            <div class="text-xs text-slate-500 mt-0.5 break-words">${[r.shop, r.login_id ? `${r.login_id}${r.role ? ` (${r.role === 'client' ? 'owner' : r.role})` : ''}` : r.role === 'visitor' ? 'login page' : '', r.page, r.build ? `build ${r.build}` : '', uaShort(r.ua)].filter(Boolean).map(esc).join(' · ')}</div>
            ${r.detail ? `<details class="mt-1"><summary class="text-xs text-slate-500 cursor-pointer">Technical detail</summary><pre class="text-[11px] whitespace-pre-wrap break-all bg-slate-50 rounded-lg p-2 mt-1 max-h-40 overflow-auto">${esc(r.detail)}</pre></details>` : ''}</div>
          <button type="button" data-solve="${r.id}" class="${C.btnSm} bg-slate-100 hover:bg-slate-200 flex-none">Solved</button></li>`; }).join('')}</ul>`
        : '<p class="text-sm text-emerald-700 font-semibold py-4 text-center">Koi error nahi 🎉</p>';
      eb.querySelectorAll('[data-solve]').forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        try { await PK.api('doctor', { action: 'error_solve', id: Number(b.dataset.solve) }); b.closest('li').remove(); errs = errs.filter((x) => String(x.id) !== b.dataset.solve); $('[data-errcount]').innerHTML = errs.length ? `<span class="ml-1 inline-grid place-items-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs">${nf(errs.length)}</span>` : ''; }
        catch (e) { b.disabled = false; PK.toast(e.message, 'error'); }
      }));
      const clr = eb.querySelector('[data-errclear]');
      if (clr) clr.onclick = async () => {
        if (!(await PK.confirm({ title: 'Error log saaf karein?', html: 'Sab errors solved maan kar hata diye jayenge. Dobara aaye to phir dikhenge.', okLabel: 'Haan, saaf kariye' }))) return;
        try { await PK.api('doctor', { action: 'repair', fix: 'clear_errors' }); loadErrors(); } catch (e) { PK.toast(e.message, 'error'); }
      };
    }
    const uaShort = (ua) => { const s = String(ua || ''); if (!s) return ''; const os = /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iPhone' : /Windows/.test(s) ? 'Windows' : /Mac/.test(s) ? 'Mac' : ''; const br = /Edg\//.test(s) ? 'Edge' : /SamsungBrowser/.test(s) ? 'Samsung' : /Firefox/.test(s) ? 'Firefox' : /Chrome|CriOS/.test(s) ? 'Chrome' : /Safari/.test(s) ? 'Safari' : ''; return [os, br].filter(Boolean).join(' '); };

    /* history */
    async function loadHistory() {
      const hb = $('[data-histbox]');
      let runs = [];
      try { runs = (await PK.api('doctor', { action: 'runs' })).runs || []; } catch (e) { runs = []; }
      if (!runs.length) { hb.innerHTML = '<p class="text-sm text-slate-400 py-3">Abhi koi history nahi.</p>'; return; }
      const pts = runs.slice(0, 20).reverse(), w = 300, h = 60, bw = Math.max(6, Math.floor(w / pts.length) - 3);
      const bars = pts.map((r, i) => { const bh = Math.max(3, Math.round(r.score / 100 * (h - 4))); return `<rect x="${i * (bw + 3)}" y="${h - bh}" width="${bw}" height="${bh}" rx="2" fill="${scoreText(r.score)[2]}"><title>${r.score} · ${when(r.at)}</title></rect>`; }).join('');
      hb.innerHTML = `<svg viewBox="0 0 ${pts.length * (bw + 3)} ${h}" class="w-full max-w-md h-16" role="img" aria-label="Score history">${bars}</svg>
        <table class="w-full text-sm mt-2"><thead><tr class="border-b border-slate-200 text-left text-slate-500"><th class="py-1.5 pr-2">Kab</th><th class="py-1.5 pr-2">Score</th><th class="py-1.5 pr-2">Problems</th><th class="py-1.5">Kisne</th></tr></thead>
        <tbody>${runs.slice(0, 10).map((r) => `<tr class="border-b border-slate-100"><td class="py-1.5 pr-2 whitespace-nowrap">${esc(when(r.at))}</td><td class="py-1.5 pr-2 font-bold ${scoreText(r.score)[1]}">${r.score}</td><td class="py-1.5 pr-2">${nf(r.fails)} ✕ · ${nf(r.warns)} !</td><td class="py-1.5">${esc(r.by_name || '—')}</td></tr>`).join('')}</tbody></table>`;
    }

    $('[data-run]').onclick = run;
    $('[data-fixall]').onclick = fixAll;
    $('[data-report]').onclick = report;
    $('[data-onlyprob]').onchange = (e) => { onlyProb = e.target.checked; paint(); };
    $('[data-errsec]').addEventListener('toggle', (e) => { if (e.target.open && !errs.length) loadErrors(); });
    $('[data-histsec]').addEventListener('toggle', (e) => { if (e.target.open) loadHistory(); });
    paint();
    if (D.last && Date.now() - D.last.at < 5 * 60e3) { loadErrors(); } else run();     // fresh result → show it; else start a checkup
  };
})(window.PK);
