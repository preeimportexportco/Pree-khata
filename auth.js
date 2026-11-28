/* =====================================================================
   Pree Khata — auth.js
   Login screen (User ID + password), logout, admin's own password change.
   Client logins are created ONLY by the Super Admin (admin-portal.js → /api/admin).
   Clients get no password/ID change option in the app.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc } = PK.u;
  PK.auth = {};

  const friendly = (msg) => {
    const m = String(msg || '');
    if (/invalid login credentials/i.test(m)) return 'User ID ya password galat hai.';
    if (/banned/i.test(m)) return 'Yeh login band kar diya gaya hai. Pree Khata team se sampark kariye.';
    if (/rate limit|too many/i.test(m)) return 'Bahut zyada koshish ho gayi. Thodi der baad try kariye.';
    if (/fetch|network/i.test(m)) return 'Internet connection check kariye.';
    return m || 'Login nahi ho paya.';
  };

  PK.auth.showLogin = (message = '') => {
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
          <form id="login-form" class="space-y-4" autocomplete="on">
            <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">User ID</span>
              <input name="login" required autocomplete="username" autocapitalize="none" spellcheck="false" class="${PK.cls.input}" placeholder="e.g. sharma.hardware"></label>
            <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Password</span>
              <div class="relative"><input name="password" type="password" required autocomplete="current-password" class="${PK.cls.input} pr-20">
              <button type="button" data-eye class="absolute right-1 top-1 h-9 px-3 text-sm font-semibold text-stone-500 rounded-md hover:bg-stone-100">Dikhao</button></div></label>
            <p data-err class="text-sm text-red-700 ${message ? '' : 'hidden'}" role="alert">${esc(message)}</p>
            <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark text-lg">Login</button>
          </form>
          <p class="text-xs text-center text-stone-400 mt-6">User ID aur password Pree Khata team deti hai. Bhool gaye? Apne Pree Khata contact ko call kariye.</p>
        </div>
      </div>`;
    const f = scr.querySelector('#login-form');
    const err = scr.querySelector('[data-err]');
    scr.querySelector('[data-eye]').onclick = (e) => {
      const p = f.elements.password; const show = p.type === 'password';
      p.type = show ? 'text' : 'password'; e.target.textContent = show ? 'Chhupao' : 'Dikhao';
    };
    setTimeout(() => f.elements.login.focus(), 30);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const id = f.elements.login.value.trim().toLowerCase();
      const pw = f.elements.password.value;
      if (!id || !pw) return;
      const btn = f.querySelector('button:not([data-eye])');
      btn.disabled = true; btn.textContent = 'Login ho raha hai…'; err.classList.add('hidden');
      const email = id.includes('@') ? id : `${id}@${PK.LOGIN_DOMAIN}`;
      const { data, error } = await PK.sb.auth.signInWithPassword({ email, password: pw });
      if (error) {
        err.textContent = friendly(error.message); err.classList.remove('hidden');
        btn.disabled = false; btn.textContent = 'Login';
        return;
      }
      PK.state.session = data.session;
      scr.innerHTML = '';
      await PK.startApp();
    };
  };

  PK.auth.logout = async () => {
    try { await PK.sb.auth.signOut(); } catch (e) {}
    try { localStorage.removeItem('pk.client'); } catch (e) {}
    PK.state.profile = null; PK.state.clients = []; PK.state.clientId = null; PK.state.support = false;
    PK.auth.showLogin();
  };

  /** Super Admin changes HIS OWN password (clients cannot). */
  PK.auth.changeOwnPassword = () => {
    if (!PK.isAdmin()) return PK.toast('Password badalne ke liye Pree Khata team se sampark kariye', 'warn');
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
