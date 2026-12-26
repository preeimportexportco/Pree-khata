/* =====================================================================
   Pree Khata — pk-security.js  (v6, browser side)
   • Device detection (OS, browser, phone/PC model where the browser allows) + editable device name
   • Every login registers its device; a heartbeat each minute; removed / blocked / idle → logged out at once
   • Super Admin 2-step: email code on a new device (trusted for 30 days after that)
   • Critical changes: the server asks for an email approval code → pop-up here → retried automatically
   • After removing a device: "Create New Password" pop-up for that ID (Save / Ignore this time)
   Wraps PK.startApp and PK.api from config.js (config.js itself is not changed).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc } = PK.u;
  const S = (PK.sec = {});
  let pingTimer = null, kicking = false;

  /* ---------------- Device ---------------- */
  S.deviceId = () => {
    try {
      let d = localStorage.getItem('pk.device');
      if (!d) { d = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); localStorage.setItem('pk.device', d); }
      return d;
    } catch (e) { return `tab-${window.PK_TAB || Date.now()}`; }
  };
  S.getLabel = () => { try { return localStorage.getItem('pk.devlabel') || ''; } catch (e) { return ''; } };
  S.setLabel = (v) => { try { v ? localStorage.setItem('pk.devlabel', String(v).slice(0, 60)) : localStorage.removeItem('pk.devlabel'); } catch (e) { /* ignore */ } };
  function parseUA(ua) {
    const os = /Windows NT 10/.test(ua) ? 'Windows' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
      : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Device';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    const m = ua.match(/Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]+?)(?: Build|\))/i);
    const model = m && !/^K$/.test(m[1].trim()) ? m[1].trim() : (/iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : '');
    return { os, browser, model };
  }
  let infoCache = null;
  S.deviceInfo = async () => {
    if (infoCache) return infoCache;
    const ua = navigator.userAgent || '';
    const info = parseUA(ua);
    try {   // Chrome / Edge / Android: real phone model + Windows version via Client Hints
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        const h = await navigator.userAgentData.getHighEntropyValues(['model', 'platform', 'platformVersion']);
        if (h.model) info.model = h.model;
        if (h.platform === 'Windows' && h.platformVersion) info.os = Number(String(h.platformVersion).split('.')[0]) >= 13 ? 'Windows 11' : 'Windows 10';
        else if (h.platform && h.platform !== 'Unknown' && !info.os) info.os = h.platform;
      }
    } catch (e) { /* not allowed */ }
    infoCache = { ...info, ua: ua.slice(0, 300) };
    return infoCache;
  };
  S.autoLabel = (i) => `${i.model || i.os} · ${i.browser}`;
  S.describe = (s) => `${s.device_label || S.autoLabel(s)}`;

  /* ---------------- Session register / heartbeat ---------------- */
  const missingV6 = (err) => /pk_session_|function .* does not exist|could not find the function|schema cache/i.test(String((err && err.message) || err || ''));
  S.register = async () => {
    const i = await S.deviceInfo();
    const label = S.getLabel() || S.autoLabel(i);
    const { data, error } = await PK.sb.rpc('pk_session_register', { p_device_id: S.deviceId(), p_label: label, p_os: i.os, p_browser: i.browser, p_model: i.model || null, p_ua: i.ua });
    if (error) { if (missingV6(error)) return { v6: false }; throw new Error(String(error.message).replace(/^DEVICE_BLOCKED:\s*/, '')); }
    return { v6: true, ...data };
  };
  S.ping = async () => {
    const { data, error } = await PK.sb.rpc('pk_session_ping');
    if (error) return missingV6(error) ? { v6: false } : { error: error.message };
    return { v6: true, ...data };
  };
  /** v30: tell the server this login is "Remember me" (no 12-hour idle logout). Old database → ignored. */
  S.markRemember = async () => {
    const on = !!(window.PK_REMEMBER && window.PK_REMEMBER.get());
    try { await PK.sb.rpc('pk_session_remember', { p_on: on }); } catch (e) { /* not run yet */ }
  };
  S.startHeartbeat = () => {
    clearInterval(pingTimer);
    S.markRemember();
    const beat = async () => {
      if (!PK.state.profile) return;
      const r = await S.ping();
      if (r.revoked) return S.kicked(r.reason);
      // v7 self-heal: logged in BEFORE the database update was run (or the row went missing) →
      // register this device now, so Access shows it and force-logout works for it.
      if (r.v6 && r.exists === false) {
        let reg = null;
        try { reg = await S.register(); } catch (e) { return; /* next beat retries */ }
        S.markRemember();
        if (reg && reg.role === 'admin' && !reg.mfa_ok) {     // Super Admin still needs 2-step on this device
          let ok = false; try { ok = await S.adminCheck(); } catch (e) { ok = false; }
          if (ok) PK.rerender(); else S.kicked('kicked');
        }
      }
    };
    pingTimer = setInterval(beat, 60000);
    S.beat = beat;
    if (!S.visBound) { S.visBound = true; document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && PK.state.profile && S.beat) S.beat(); }); }
  };
  /** Makes sure this login is registered (used by Access before listing devices). */
  S.ensure = async () => {
    const r = await S.ping();
    if (r.v6 !== false && (r.error || !r.exists)) { try { return await S.register(); } catch (e) { return r; } }
    return r;
  };
  S.end = async () => { clearInterval(pingTimer); try { await PK.sb.rpc('pk_session_end'); } catch (e) { /* ignore */ } };
  /** This device was removed / blocked / expired → straight to the login screen. */
  S.kicked = async (reason) => {
    if (kicking) return; kicking = true;
    clearInterval(pingTimer);
    const msg = reason === 'idle' ? 'Session expire ho gaya (12 ghante se use nahi hua) — dobara login kariye.'
      : reason === 'blocked' ? 'Yeh device block kar diya gaya hai.'
      : reason === 'disabled' ? 'Yeh login band kar diya gaya hai.'
      : 'Aapko is device se logout kar diya gaya hai. Dobara login kariye.';
    const wasAdmin = PK.isAdmin();
    PK.state.profile = null; PK.state.clients = []; PK.state.clientId = null; PK.state.support = false;
    try { await PK.sb.auth.signOut({ scope: 'local' }); } catch (e) { /* ignore */ }
    try { sessionStorage.removeItem(`pk-auth-${window.PK_TAB}`); } catch (e) { /* ignore */ }
    kicking = false;
    PK.auth.showLogin(msg, wasAdmin ? 'admin' : 'user');
  };

  /* ---------------- Code pop-up (2-step login + approvals) ---------------- */
  /**
   * Shows the 6-digit code pop-up. attempt(code, otpId) must resolve on success or throw (message shown).
   * Resolves the attempt's result, or null when cancelled.
   */
  S.codePrompt = ({ title, summary, sent_to = [], minutes = 10, otp_id, trustOption = false }, attempt) => new Promise((resolve) => {
    let otpId = otp_id, done = false;
    const m = PK.modal({ title, body: `
      <form class="space-y-3" autocomplete="off">
        <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm"><div class="font-semibold">${esc(summary || '')}</div>
          <div class="text-amber-900 mt-1" data-sent>Code bheja gaya: <b>${esc(sent_to.join(', ') || 'protected email')}</b> · ${esc(minutes)} minute valid</div></div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Email mein aaya 6-digit code</span>
          <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required class="${PK.cls.input} text-center text-2xl tracking-[0.5em] font-bold"></label>
        ${trustOption ? '<label class="flex items-center gap-2 text-sm"><input type="checkbox" name="trust" checked class="w-5 h-5 accent-blue-600"> Is device ko 30 din yaad rakho (har baar code nahi)</label>' : ''}
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Verify</button>
        <div class="flex justify-between text-sm"><button type="button" data-resend class="font-semibold text-wa-dark underline underline-offset-4 min-h-[40px]">Naya code bhejo</button><button type="button" data-cancel class="font-semibold text-slate-500 min-h-[40px]">Cancel</button></div>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    const fin = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const wrap = m.el.closest('.modal-wrap');
    if (wrap) wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) { if (!done) { done = true; resolve(null); } } });
    m.el.querySelector('[data-cancel]').onclick = () => fin(null);
    m.el.querySelector('[data-resend]').onclick = async () => {
      err.classList.add('hidden');
      try { const r = await PK.api('security', { action: 'otp_resend', otp_id: otpId }); otpId = r.otp_id; m.el.querySelector('[data-sent]').innerHTML = `Naya code bheja: <b>${esc((r.sent_to || []).join(', '))}</b>`; }
      catch (x) { err.textContent = x.message; err.classList.remove('hidden'); }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const code = f.elements.code.value.trim();
      if (!/^\d{6}$/.test(code)) { err.textContent = '6 digit ka code daaliye'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true; btn.textContent = 'Checking…';
      try { const r = await attempt(code, otpId, f.elements.trust ? f.elements.trust.checked : false); fin(r === undefined ? true : r); }
      catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Verify'; f.elements.code.select(); }
    };
  });

  /* ---------------- Super Admin 2-step on login ---------------- */
  const trustKey = (uid) => `pk.trust.${uid}`;
  S.adminCheck = async () => {
    const uid = PK.state.session && PK.state.session.user ? PK.state.session.user.id : '';
    let saved = null; try { saved = JSON.parse(localStorage.getItem(trustKey(uid)) || 'null'); } catch (e) { saved = null; }
    const r = await PK.api('security', { action: 'login_check', device_id: S.deviceId(), trust_token: saved && saved.device_id === S.deviceId() ? saved.token : '' });
    if (r.warning) setTimeout(() => PK.toast(r.warning, 'warn'), 1500);
    if (!r.otp_required) return true;
    const ok = await S.codePrompt({ title: 'Super Admin — 2-step verification', summary: 'Naye device se Super Admin login', sent_to: r.sent_to, minutes: r.minutes, otp_id: r.otp_id, trustOption: true },
      async (code, otpId, trust) => {
        const v = await PK.api('security', { action: 'otp_verify', otp_id: otpId, code, trust });
        if (v.trust_token) { try { localStorage.setItem(trustKey(uid), JSON.stringify({ device_id: S.deviceId(), token: v.trust_token })); } catch (e) { /* ignore */ } }
        return true;
      });
    return !!ok;
  };

  /* ---------------- startApp: register device (+ 2-step for admin) first ---------------- */
  const origStart = PK.startApp;
  PK.startApp = async () => {
    try {
      let st = await S.ping();
      if (st.v6 !== false) {
        if (st.error || !st.exists) st = await S.register();
        if (st.revoked) return S.kicked(st.reason);
        if (st.role === 'admin' && !st.mfa_ok) {
          let ok = false;
          try { ok = await S.adminCheck(); }
          catch (e) {
            await PK.sb.auth.signOut({ scope: 'local' }).catch(() => {});
            return PK.auth.showLogin(`${e.message}${e.code === 'MAIL_FAIL' ? ' — Emergency: Vercel mein ADMIN_2STEP = off set karke Redeploy kariye.' : ''}`, 'admin');
          }
          if (!ok) { await PK.sb.auth.signOut({ scope: 'local' }).catch(() => {}); return PK.auth.showLogin('Verification cancel hua — dobara login kariye.', 'admin'); }
        }
      }
      S.startHeartbeat();          // also runs before the v6/v7 SQL is installed → registers itself once it is
    } catch (e) {
      await PK.sb.auth.signOut({ scope: 'local' }).catch(() => {});
      return PK.auth.showLogin(e.message || String(e));
    }
    return origStart();
  };

  /* ---------------- PK.api: approvals + removed sessions ---------------- */
  const origApi = PK.api;
  PK.api = async (name, body) => {
    try { return await origApi(name, body); }
    catch (e) {
      if (e.code === 'OTP_REQUIRED' && e.details && e.details.otp_id) {
        const d = e.details;
        const res = await S.codePrompt({ title: 'Email approval chahiye', summary: d.summary, sent_to: d.sent_to, minutes: d.minutes, otp_id: d.otp_id },
          (code, otpId) => origApi(name, { ...body, otp: { id: otpId, code } }));
        if (res === null) { const x = new Error('Approval cancel kar diya — kuch nahi badla'); x.code = 'OTP_CANCELLED'; throw x; }
        return res;
      }
      if (e.code === 'SESSION_REVOKED') S.kicked(/expire/i.test(e.message) ? 'idle' : 'kicked');
      throw e;
    }
  };

  /* ---------------- "Create New Password" pop-up (after removing a device / user) ---------------- */
  S.passwordPopup = (t) => new Promise((resolve) => {
    if (!t || !t.user_id) return resolve(false);
    const m = PK.modal({ title: `Secure this ID — ${t.login_id || ''}`, body: `
      <form class="space-y-3" autocomplete="off">
        <p class="text-sm text-slate-600"><b>${esc(t.display_name || t.login_id || '')}</b> (${esc(PK.roleLabel(t.role))}) ka device hata diya gaya. Agar password kisi aur ke paas ho sakta hai, abhi naya password bana dijiye.</p>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Create New Password</span><input name="p1" type="password" minlength="8" autocomplete="new-password" class="${PK.cls.input}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Confirm Password</span><input name="p2" type="password" minlength="8" autocomplete="new-password" class="${PK.cls.input}"></label>
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" data-show class="w-4 h-4"> Password dikhao</label>
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <div class="flex gap-2"><button class="${PK.cls.btn} flex-1 bg-wa text-white hover:bg-wa-dark">Save New Password</button><button type="button" data-ignore class="${PK.cls.btn} bg-slate-100">Ignore this time</button></div>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    let done = false; const fin = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const wrap = m.el.closest('.modal-wrap'); if (wrap) wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) { if (!done) { done = true; resolve(false); } } });
    m.el.querySelector('[data-ignore]').onclick = () => fin(false);
    m.el.querySelector('[data-show]').onchange = (e) => { f.elements.p1.type = f.elements.p2.type = e.target.checked ? 'text' : 'password'; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const a = f.elements.p1.value, b = f.elements.p2.value;
      if (a.length < 8) { err.textContent = 'Kam se kam 8 characters'; err.classList.remove('hidden'); return; }
      if (a !== b) { err.textContent = 'Dono password same nahi hain'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
      try { await PK.api('security', { action: 'set_password', user_id: t.user_id, password: a }); PK.toast(`${t.login_id}: naya password save ho gaya`); fin(true); }
      catch (x) { if (x.code === 'OTP_CANCELLED') { fin(false); return; } err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
    };
  });
})(window.PK);
