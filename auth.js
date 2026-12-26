/* =====================================================================
   Pree Khata — auth.js
   Login screen (v8, one screen): "Login as Client" (User ID + password) · "Login as Admin"
     (email OR admin username) — both open a compact pop-up · Sign Up plans · Customer Support
   Each section only accepts its own roles. Exact Supabase errors are shown.
   Logins are created only by the Super Admin (owners/admins) or the Shop Owner (staff).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc } = PK.u;
  PK.auth = {};

  /** Admin ID / User ID → Supabase Auth email. A real email is used exactly as typed. */
  const toEmail = (id) => { const v = String(id || '').trim().toLowerCase(); return v.includes('@') ? v : `${v}@${PK.LOGIN_DOMAIN}`; };

  const hint = (msg) => {
    const m = String(msg || '');
    if (/invalid login credentials/i.test(m)) return 'ID ya password galat hai.';
    if (/email not confirmed/i.test(m)) return 'Email confirm nahi hai — Supabase mein supabase/fix-admin.sql chalaiye (ya Users → user → Confirm email).';
    if (/banned/i.test(m)) return 'Yeh login abhi band hai — naya staff ho to Super Admin ki approval ka intezaar kariye, warna shop owner se baat kariye.';
    if (/rate limit|too many/i.test(m)) return 'Bahut zyada koshish — thodi der baad try kariye.';
    if (/fetch|network/i.test(m)) return 'Internet connection check kariye.';
    return '';
  };
  const showErr = (el, message, raw) => {
    const h = hint(raw);
    el.innerHTML = `${esc(message || h || 'Login nahi ho paya.')}${raw ? `<div class="text-xs text-red-500 mt-1 font-mono">Supabase: ${esc(raw)}</div>` : ''}${h && message ? `<div class="text-xs mt-1">${esc(h)}</div>` : ''}`;
    el.classList.remove('hidden');
  };

  function pwField(name, id) {
    return `<div class="relative"><input id="${id}" name="${name}" type="password" required autocomplete="current-password" class="${PK.cls.input} pr-24">
      <button type="button" data-eye="${id}" class="absolute right-1 top-1 h-9 px-3 text-sm font-semibold text-slate-500 rounded-md hover:bg-slate-100" aria-controls="${id}">Dikhao</button></div>`;
  }

  /* v8 login page (one screen, no scrolling): logo → "Login as Client" / "Login as Admin" (forms open in a
     pop-up) → "Sign Up" with the 3 plan cards in one row (Super Admin toggle) → "Customer Support". */
  const devField = (id) => `<details class="text-sm"><summary class="cursor-pointer text-slate-500 font-semibold min-h-[32px]">Is device ka naam (optional)</summary>
      <input name="devlabel" id="${id}" maxlength="60" class="${PK.cls.input} mt-1" placeholder="e.g. Kunika's Dell Laptop / Nick's Redmi 12 5G" value="${esc(PK.sec ? PK.sec.getLabel() : '')}">
      <span class="block text-xs text-slate-400 mt-1">Access panel mein isi naam se yeh device dikhega.</span></details>`;
  // v30: "Remember me" — stay logged in on this device (refresh / window closed) until Logout.
  const remField = (id) => `<label for="${id}" class="flex items-start gap-2.5 text-sm cursor-pointer select-none min-h-[32px]">
      <input type="checkbox" name="remember" id="${id}" class="mt-0.5 w-5 h-5 flex-none accent-[rgb(var(--pk-primary))]" ${window.PK_REMEMBER && window.PK_REMEMBER.get() ? 'checked' : ''}>
      <span><span class="font-semibold text-slate-700">Remember me</span><span class="block text-xs text-slate-400">Is device par login yaad rahega — refresh ya window band karne par bhi. Logout dabane tak. Sirf apne phone / computer par tick kariye.</span></span></label>`;
  const formHTML = (mode) => mode === 'admin'
    ? `<form id="admin-form" class="space-y-4" autocomplete="on" aria-label="Admin login">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Admin ID</span>
          <input name="login" required autocomplete="username" autocapitalize="none" spellcheck="false" class="${PK.cls.input}" placeholder="email ya admin username"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span>${pwField('password', 'pw-admin')}</label>
        ${remField('rem-admin')}
        ${devField('dev-admin')}
        <div data-err class="text-sm text-red-700 hidden" role="alert"></div>
        <button type="submit" class="${PK.cls.btn} w-full bg-ink text-white hover:bg-slate-700 text-lg">Admin Login</button>
      </form>`
    : `<form id="user-form" class="space-y-4" autocomplete="on" aria-label="Client / Staff login">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">User ID</span>
          <input name="login" required autocomplete="username" autocapitalize="none" spellcheck="false" class="${PK.cls.input}" placeholder="e.g. sharma.hardware"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span>${pwField('password', 'pw-user')}</label>
        ${remField('rem-user')}
        ${devField('dev-user')}
        <div data-err class="text-sm text-red-700 hidden" role="alert"></div>
        <button type="submit" class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark text-lg">Login</button>
        <p class="text-xs text-center text-slate-400">User ID aur password aapke shop owner / Pree Khata team deti hai. "Remember me" tick na ho to har naye tab par dobara login karna hota hai.</p>
      </form>`;

  /** Opens the compact Sign-In pop-up (Client / Staff or Admin). */
  PK.auth.openLogin = (mode = 'user', message = '') => {
    document.querySelectorAll('#modal-root .modal-wrap').forEach((w) => w.remove());
    const m = PK.modal({ title: mode === 'admin' ? 'Login as Admin' : 'Login as Client / Staff', body: formHTML(mode) });
    const f = m.el.querySelector('form');
    m.el.querySelectorAll('[data-eye]').forEach((btn) => (btn.onclick = () => {
      const inp = m.el.querySelector('#' + btn.dataset.eye); const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password'; btn.textContent = show ? 'Chhupao' : 'Dikhao';
    }));
    if (message) showErr(f.querySelector('[data-err]'), message);
    f.onsubmit = (e) => { e.preventDefault(); submit(f, mode, m); };
    return m;
  };

  PK.auth.showLogin = (message = '', mode = 'user') => {
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('modal-root').innerHTML = '';
    if (PK.voice) PK.voice.stop();
    const scr = document.getElementById('auth-screen');
    scr.classList.remove('hidden');
    const b = PK.state.brand || {};
    scr.innerHTML = `
      <div class="pk-login-bg min-h-[100dvh] grid place-items-center px-3 py-3 sm:py-6">
        <main class="w-full max-w-[480px] bg-white rounded-3xl shadow-2xl border-2 border-blue-200 px-4 py-4 sm:px-6 sm:py-6 flex flex-col gap-3 sm:gap-4" aria-label="Sign in">
          <div class="flex justify-center">${PK.brandLogoHTML ? PK.brandLogoHTML({ height: 52, maxWidth: 210 }) : ''}</div>
          <h1 class="sr-only">${esc(b.brand_name || 'Pree Bolta Sunta Khata')} — Sign in</h1>
          <nav class="flex flex-col items-center gap-0.5" aria-label="Login options">
            <button type="button" id="open-client" class="font-head text-lg sm:text-xl font-extrabold text-ink leading-tight px-4 pb-1 min-h-[40px] border-b-[3px] border-wa hover:text-wa-dark">Login as Client</button>
            <button type="button" id="toggle-admin" class="font-head text-sm sm:text-base font-semibold text-slate-500 hover:text-ink px-4 min-h-[36px]">Login as Admin</button>
          </nav>
          <section id="login-signup" aria-label="Sign up"></section>
          <section id="login-app" aria-label="App download"></section>
          <div id="login-support"></div>
        </main>
      </div>`;
    if (PK.signup) PK.signup.mount(scr);            // "Sign Up" + the 3 plan cards (if ON in Super Admin)
    if (PK.pwa) PK.pwa.mountLogin(scr);             // v10: Android / iPhone app install
    if (PK.support) PK.support.mountLogin(scr);     // Customer Support link (if ON)
    scr.querySelector('#open-client').onclick = () => PK.auth.openLogin('user');
    scr.querySelector('#toggle-admin').onclick = () => PK.auth.openLogin('admin');
    if (message) PK.auth.openLogin(mode === 'admin' ? 'admin' : 'user', message);
  };

  async function submit(form, mode, modal) {
    const err = form.querySelector('[data-err]');
    if (PK.voice) { PK.voice.unlock(); PK.voice.armGreeting(); }     // v8: this tap allows the Hindi greeting to play
    const id = form.elements.login.value.trim();
    const pw = form.elements.password.value;
    if (!id || !pw) return;
    if (PK.sec && form.elements.devlabel) PK.sec.setLabel(form.elements.devlabel.value.trim());
    const remember = !!(form.elements.remember && form.elements.remember.checked);
    if (window.PK_REMEMBER) window.PK_REMEMBER.set(remember);     // must be set before sign-in saves the login
    const btn = form.querySelector('button[type=submit]'), label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Login ho raha hai…'; err.classList.add('hidden');
    const done = () => { btn.disabled = false; btn.textContent = label; };

    const { data, error } = await PK.sb.auth.signInWithPassword({ email: toEmail(id), password: pw });
    if (error) { done(); return showErr(err, '', error.message); }

    const { data: profile, error: pErr } = await PK.sb.from('profiles').select('role,login_id,client_id').eq('user_id', data.user.id).maybeSingle();
    if (pErr || !profile) {
      await PK.sb.auth.signOut(); done();
      return showErr(err, mode === 'admin' ? 'Login sahi hai, par is account ka admin profile nahi mila. Supabase mein supabase/fix-admin.sql chalaiye.' : 'Is login ka Pree Khata account nahi mila. Admin se sampark kariye.', pErr && pErr.message);
    }
    if (mode === 'admin' && profile.role !== 'admin') {
      await PK.sb.auth.signOut(); done();
      return showErr(err, 'Yeh admin ID nahi hai. Client / Staff "Login as Client" se aayein.');
    }
    if (mode === 'user' && profile.role === 'admin') {
      await PK.sb.auth.signOut(); done();
      return showErr(err, 'Admin ke liye "Login as Admin" use kariye.');
    }
    PK.state.session = data.session;
    PK.state.remember = remember;
    done();
    if (modal) modal.close();
    await PK.startApp();          // device check + Super Admin 2-step happen here (login screen stays behind the pop-up)
    if (PK.state.profile) document.getElementById('auth-screen').innerHTML = '';
  }

  PK.auth.logout = async () => {
    const wasAdmin = PK.isAdmin();
    if (PK.sec) await PK.sec.end();          // this device disappears from Access → Active devices
    PK.state.profile = null; PK.state.clients = []; PK.state.clientId = null; PK.state.support = false;
    try { await PK.sb.auth.signOut({ scope: 'local' }); } catch (e) {}
    try { localStorage.removeItem('pk.client'); } catch (e) {}
    PK.auth.showLogin('', wasAdmin ? 'admin' : 'user');
  };

  /** Admin changes his OWN password from the header button (also available in Admin Accounts). */
  PK.auth.changeOwnPassword = () => {
    if (!PK.isAdmin()) return PK.toast('Password badalne ke liye apne shop owner / Pree Khata team se sampark kariye', 'warn');
    const m = PK.modal({ title: 'Change my password', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">New password (min 8)</span><input name="p1" type="password" minlength="8" required autocomplete="new-password" class="${PK.cls.input}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Repeat new password</span><input name="p2" type="password" minlength="8" required autocomplete="new-password" class="${PK.cls.input}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save password</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const a = f.elements.p1.value, b = f.elements.p2.value;
      if (a.length < 8) { err.textContent = 'Kam se kam 8 characters'; err.classList.remove('hidden'); return; }
      if (a !== b) { err.textContent = 'Dono password same nahi hain'; err.classList.remove('hidden'); return; }
      // v6: Super Admin password = critical change → email approval code (server checks it)
      try { await PK.api('security', { action: 'set_password', user_id: PK.state.session.user.id, password: a }); }
      catch (x) { err.textContent = x.message; err.classList.remove('hidden'); return; }
      m.close(); PK.toast('Password badal gaya');
    };
  };

  document.addEventListener('click', (e) => {
    if (e.target.closest('#btn-logout')) PK.auth.logout();
    if (e.target.closest('#btn-mypass')) PK.auth.changeOwnPassword();
  });
})(window.PK);
