/* =====================================================================
   Pree Khata — auth.js
   Login screen:
     • default  : User / Client / Staff login (User ID + password)
     • below it : "Login as admin" → Admin ID (email OR admin username) + password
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
    if (/banned/i.test(m)) return 'Yeh login band kar diya gaya hai.';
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
      <button type="button" data-eye="${id}" class="absolute right-1 top-1 h-9 px-3 text-sm font-semibold text-stone-500 rounded-md hover:bg-stone-100" aria-controls="${id}">Dikhao</button></div>`;
  }

  PK.auth.showLogin = (message = '', mode = 'user') => {
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('modal-root').innerHTML = '';
    const scr = document.getElementById('auth-screen');
    scr.classList.remove('hidden');
    const b = PK.state.brand || {};
    const logo = b.logo_url && /^(https:\/\/|data:image\/)/.test(b.logo_url)
      ? `<img src="${esc(b.logo_url)}" alt="" class="w-20 h-20 rounded-2xl object-contain bg-white border border-stone-200 mx-auto">`
      : '<div class="w-20 h-20 rounded-2xl bg-wa text-white grid place-items-center font-head font-extrabold text-4xl mx-auto">P</div>';
    scr.innerHTML = `
      <div class="min-h-screen grid place-items-center px-4 py-10 chatbg">
        <div class="w-full max-w-sm bg-white rounded-3xl shadow-xl border border-stone-200 p-6 sm:p-8">
          ${logo}
          <h1 class="font-head text-3xl font-extrabold text-center mt-4 leading-none">${esc(b.brand_name || 'Pree Khata')}</h1>
          <p class="text-center text-sm text-stone-500 mt-1 mb-6">Billing · Stock · E-Way Bill</p>

          <form id="user-form" class="space-y-4" autocomplete="on" aria-label="User / Client / Staff login">
            <div class="text-sm font-bold text-stone-600">User / Client / Staff Login</div>
            <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">User ID</span>
              <input name="login" required autocomplete="username" autocapitalize="none" spellcheck="false" class="${PK.cls.input}" placeholder="e.g. sharma.hardware"></label>
            <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Password</span>${pwField('password', 'pw-user')}</label>
            <div data-err class="text-sm text-red-700 hidden" role="alert"></div>
            <button type="submit" class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark text-lg">Login</button>
          </form>

          <div class="text-center mt-4">
            <button type="button" id="toggle-admin" aria-expanded="false" aria-controls="admin-form" class="text-sm font-semibold text-stone-600 underline underline-offset-4 hover:text-ink min-h-[44px] px-2">Login as admin</button>
          </div>

          <form id="admin-form" class="space-y-4 hidden mt-2 pt-4 border-t border-stone-200" autocomplete="on" aria-label="Admin login">
            <div class="text-sm font-bold text-stone-600">Admin Login</div>
            <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Admin ID</span>
              <input name="login" required autocomplete="username" autocapitalize="none" spellcheck="false" class="${PK.cls.input}" placeholder="email ya admin username"></label>
            <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Password</span>${pwField('password', 'pw-admin')}</label>
            <div data-err class="text-sm text-red-700 hidden" role="alert"></div>
            <button type="submit" class="${PK.cls.btn} w-full bg-ink text-white hover:bg-stone-700 text-lg">Admin Login</button>
          </form>

          <p class="text-xs text-center text-stone-400 mt-6">User ID aur password aapke shop owner / Pree Khata team deti hai.</p>
        </div>
      </div>`;

    const uf = scr.querySelector('#user-form'), af = scr.querySelector('#admin-form'), tg = scr.querySelector('#toggle-admin');
    scr.querySelectorAll('[data-eye]').forEach((btn) => (btn.onclick = () => {
      const inp = scr.querySelector('#' + btn.dataset.eye); const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password'; btn.textContent = show ? 'Chhupao' : 'Dikhao';
    }));
    const openAdmin = (open) => {
      af.classList.toggle('hidden', !open); tg.setAttribute('aria-expanded', String(open));
      if (open) setTimeout(() => af.elements.login.focus(), 30);
    };
    tg.onclick = () => openAdmin(af.classList.contains('hidden'));

    if (mode === 'admin') { openAdmin(true); if (message) showErr(af.querySelector('[data-err]'), message); }
    else { setTimeout(() => uf.elements.login.focus(), 30); if (message) showErr(uf.querySelector('[data-err]'), message); }

    uf.onsubmit = (e) => { e.preventDefault(); submit(uf, 'user'); };
    af.onsubmit = (e) => { e.preventDefault(); submit(af, 'admin'); };
  };

  async function submit(form, mode) {
    const err = form.querySelector('[data-err]');
    const id = form.elements.login.value.trim();
    const pw = form.elements.password.value;
    if (!id || !pw) return;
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
      return showErr(err, 'Yeh admin ID nahi hai. Client / Staff upar wale login se aayein.');
    }
    if (mode === 'user' && profile.role === 'admin') {
      await PK.sb.auth.signOut(); done();
      return showErr(err, 'Admin ke liye neeche "Login as admin" use kariye.');
    }
    PK.state.session = data.session;
    document.getElementById('auth-screen').innerHTML = '';
    await PK.startApp();
  }

  PK.auth.logout = async () => {
    const wasAdmin = PK.isAdmin();
    PK.state.profile = null; PK.state.clients = []; PK.state.clientId = null; PK.state.support = false;
    try { await PK.sb.auth.signOut(); } catch (e) {}
    try { localStorage.removeItem('pk.client'); } catch (e) {}
    PK.auth.showLogin('', wasAdmin ? 'admin' : 'user');
  };

  /** Admin changes his OWN password from the header button (also available in Admin Accounts). */
  PK.auth.changeOwnPassword = () => {
    if (!PK.isAdmin()) return PK.toast('Password badalne ke liye apne shop owner / Pree Khata team se sampark kariye', 'warn');
    const m = PK.modal({ title: 'Change my password', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">New password (min 8)</span><input name="p1" type="password" minlength="8" required autocomplete="new-password" class="${PK.cls.input}"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Repeat new password</span><input name="p2" type="password" minlength="8" required autocomplete="new-password" class="${PK.cls.input}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save password</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const a = f.elements.p1.value, b = f.elements.p2.value;
      if (a.length < 8) { err.textContent = 'Kam se kam 8 characters'; err.classList.remove('hidden'); return; }
      if (a !== b) { err.textContent = 'Dono password same nahi hain'; err.classList.remove('hidden'); return; }
      const { error } = await PK.sb.auth.updateUser({ password: a });
      if (error) { err.textContent = error.message; err.classList.remove('hidden'); return; }
      m.close(); PK.toast('Password badal gaya');
    };
  };

  document.addEventListener('click', (e) => {
    if (e.target.closest('#btn-logout')) PK.auth.logout();
    if (e.target.closest('#btn-mypass')) PK.auth.changeOwnPassword();
  });
})(window.PK);
