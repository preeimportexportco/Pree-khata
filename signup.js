/* =====================================================================
   Pree Khata — signup.js  (v8, public Sign-In page)
   • "New here? Don't have a User ID? Sign Up" under the login card
   • Plans showcase (Essential / Elite / Exclusive) when the Super Admin turned
     "Show Subscription Plans on Sign-In Page" ON
   • Sign-Up: details → email OTP (60-second live timer, Resend OTP) → request
     goes to Super Admin → "New Plan Requests / Sign-Up Leads"
   • Gmail SMTP not set yet → the request is still saved (marked "Email not verified")
   No login needed — talks to /api/signup with plain fetch.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc } = PK.u;
  const SU = (PK.signup = {});
  const SECONDS = 60;

  async function post(body) {
    let r;
    try { r = await fetch('/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch (e) { throw new Error('Internet connection check kariye'); }
    let j = {}; try { j = await r.json(); } catch (e) { j = {}; }
    if (!r.ok) { const e = new Error(r.status === 404 ? 'Sign-up service abhi live nahi hai (api/signup.js deploy kariye)' : j.error || `Error ${r.status}`); e.code = j.code; e.status = r.status; throw e; }
    return j;
  }
  const plans = () => (PK.plans ? PK.plans.list() : []);

  /** Called by auth.js after the login screen is drawn. */
  /** v8 login page: "Sign Up" heading + the 3 plans in ONE row (when the Super Admin toggle is ON) → pop-up form */
  SU.mount = (scr) => {
    const slot = scr.querySelector('#login-signup');
    if (!slot) return;
    const show = !!(PK.state.showPlansLogin && PK.plans);
    const rule = (label) => `<div class="flex items-center gap-3"><span class="h-px flex-1 bg-blue-200"></span>${label}<span class="h-px flex-1 bg-blue-200"></span></div>`;
    slot.innerHTML = show
      ? `${rule('<button type="button" data-signup class="font-head text-base sm:text-lg font-extrabold text-ink hover:text-wa-dark min-h-[36px] px-1">Sign Up</button>')}
        <div class="grid grid-cols-3 gap-2 mt-1.5" role="list">${plans().map((p) => `<button type="button" role="listitem" data-plan="${esc(p.id)}" class="block text-left rounded-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-300" aria-label="Buy / Select ${esc(p.name)} plan — ₹${esc(String(p.price))} per user per month">${PK.plans.miniCardHTML(p)}</button>`).join('')}</div>
        <p class="pk-plan-note text-center text-[11px] text-slate-500 mt-1.5">Plan par tap kariye → naam, email, mobile → Pree team User ID degi</p>`
      : `${rule('<span class="font-head text-base sm:text-lg font-extrabold text-ink">Sign Up</span>')}
        <p class="text-center text-sm text-slate-600 mt-2">New here? Don't have a User ID?</p>
        <button type="button" data-signup class="${PK.cls.btnSm} w-full mt-2 bg-white border-2 border-wa text-wa-dark hover:bg-blue-50">Sign Up</button>`;
    slot.querySelectorAll('[data-signup]').forEach((b) => (b.onclick = () => SU.open()));
    slot.querySelectorAll('[data-plan]').forEach((b) => (b.onclick = () => SU.open(b.dataset.plan)));
  };

  /** The Sign-Up pop-up. */
  SU.open = (planId = '') => {
    let reqId = null, timer = null, deadline = 0, form = {};
    const pl = plans().find((p) => p.id === planId);
    const m = PK.modal({ title: pl ? `${pl.name} plan — Sign Up` : 'Sign Up — User ID ke liye request', body: '<div data-step></div>' });
    const box = m.el.querySelector('[data-step]');
    const stop = () => { clearInterval(timer); timer = null; };
    const wrapEl = m.el.closest('.modal-wrap');
    if (wrapEl) new MutationObserver((_, ob) => { if (!document.body.contains(wrapEl)) { stop(); ob.disconnect(); } }).observe(document.getElementById('modal-root') || document.body, { childList: true, subtree: true });

    const stepDetails = (msg = '') => {
      stop();
      box.innerHTML = `<form class="space-y-3" novalidate>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Full Name *</span><input name="full_name" required maxlength="60" autocomplete="name" class="${PK.cls.input}" value="${esc(form.full_name || '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Business / Firm Name *</span><input name="business_name" required maxlength="80" autocomplete="organization" class="${PK.cls.input}" value="${esc(form.business_name || '')}" placeholder="e.g. Gupta Traders"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Email ID * <span class="font-normal text-slate-400">(OTP isi par aayega)</span></span><input name="email" type="email" required maxlength="120" autocomplete="email" class="${PK.cls.input}" value="${esc(form.email || '')}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Mobile Number *</span>
          <div class="flex"><span class="inline-flex items-center px-3 rounded-l-xl border border-r-0 border-slate-300 bg-slate-50 font-semibold text-slate-600">+91</span><input name="phone" type="tel" inputmode="numeric" required maxlength="14" autocomplete="tel-national" class="${PK.cls.input} rounded-l-none" value="${esc(form.phone || '')}" placeholder="98XXXXXXXX"></div></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Plan interest</span><select name="plan" class="${PK.cls.input}">
          ${plans().map((p) => `<option value="${esc(p.id)}" ${(form.plan || planId) === p.id ? 'selected' : ''}>${esc(p.name)} — ₹${esc(p.price)}/user/month + GST</option>`).join('')}
          <option value="" ${(form.plan || planId) ? '' : 'selected'}>Abhi pakka nahi</option></select></label>
        <input name="website" tabindex="-1" autocomplete="off" class="hidden" aria-hidden="true">
        <p data-err class="text-sm text-red-700 ${msg ? '' : 'hidden'}" role="alert">${esc(msg)}</p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark text-lg">Continue</button>
        <p class="text-xs text-slate-500 text-center">Email par 6-digit OTP aa sakta hai (1 minute valid). Request milne ke baad Pree team aapka User ID banayegi.</p>
      </form>`;
      const f = box.querySelector('form'), err = box.querySelector('[data-err]');
      f.elements[form.full_name ? 'email' : 'full_name'].focus();
      f.onsubmit = async (e) => {
        e.preventDefault();
        const E = f.elements;
        form = { full_name: E.full_name.value.trim(), business_name: E.business_name.value.trim(), email: E.email.value.trim(), phone: E.phone.value.trim(), plan: E.plan.value };
        const ph = form.phone.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
        const bad = [];
        if (form.full_name.length < 2) bad.push('Poora naam likhiye');
        if (!form.business_name) bad.push('Business / firm ka naam likhiye');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email)) bad.push('Email ID sahi nahi');
        if (!/^[6-9]\d{9}$/.test(ph)) bad.push('10 digit mobile number (6/7/8/9 se shuru)');
        if (bad.length) { err.textContent = bad.join(' · '); err.classList.remove('hidden'); return; }
        form.phone = ph;
        const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Bhej rahe hain…';
        try {
          const r = await post({ action: 'start', ...form, website: E.website.value });
          if (r.already) return stepDone(r.message);
          if (r.submitted) return stepDone(null, r.verified === false);
          reqId = r.request_id; stepOtp(r.expires_in || SECONDS);
        } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Continue'; }
      };
    };

    const stepOtp = (secs) => {
      box.innerHTML = `<form class="space-y-3" autocomplete="off">
        <div class="rounded-xl bg-blue-50 border border-blue-200 p-3 text-sm">OTP bheja gaya: <b class="break-all">${esc(form.email)}</b><br><span class="text-slate-500">Inbox / Spam / Promotions dekhiye.</span> <button type="button" data-back class="underline font-semibold">Email badlo</button></div>
        <div class="flex items-center justify-center gap-3" aria-live="polite">
          <div class="relative w-16 h-16"><svg viewBox="0 0 36 36" class="w-16 h-16 -rotate-90"><circle cx="18" cy="18" r="16" fill="none" stroke="#e2e8f0" stroke-width="3"/><circle data-ring cx="18" cy="18" r="16" fill="none" stroke="rgb(var(--pk-primary))" stroke-width="3" stroke-linecap="round" stroke-dasharray="100.5" stroke-dashoffset="0"/></svg>
            <span data-sec class="absolute inset-0 grid place-items-center font-head font-extrabold text-lg tabular-nums">0:60</span></div>
          <div class="text-sm text-slate-600" data-state>OTP type kariye — timer chal raha hai</div>
        </div>
        <label class="block"><span class="sr-only">6-digit OTP</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" class="${PK.cls.input} text-center text-2xl tracking-[0.5em] font-bold" placeholder="••••••"></label>
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button data-verify class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark text-lg">Verify &amp; Submit</button>
        <button type="button" data-resend class="${PK.cls.btn} w-full bg-white border-2 border-wa text-wa-dark hidden">Resend OTP</button>
      </form>`;
      const f = box.querySelector('form'), err = box.querySelector('[data-err]'), vbtn = box.querySelector('[data-verify]'), rbtn = box.querySelector('[data-resend]');
      const secEl = box.querySelector('[data-sec]'), ring = box.querySelector('[data-ring]'), state = box.querySelector('[data-state]');
      f.elements.code.focus();
      box.querySelector('[data-back]').onclick = () => stepDetails();
      const expire = () => {
        stop(); secEl.textContent = '0:00'; ring.style.strokeDashoffset = '100.5';
        state.innerHTML = '<b class="text-red-600">OTP expire ho gaya</b> — naya OTP mangaiye';
        vbtn.disabled = true; vbtn.classList.add('opacity-50'); rbtn.classList.remove('hidden');
      };
      const start = (s) => {
        stop(); deadline = Date.now() + s * 1000;
        vbtn.disabled = false; vbtn.classList.remove('opacity-50'); rbtn.classList.add('hidden'); state.textContent = 'OTP type kariye — timer chal raha hai';
        const tick = () => {
          const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
          secEl.textContent = `0:${String(left).padStart(2, '0')}`;
          ring.style.strokeDashoffset = String(100.5 * (1 - left / s));
          secEl.classList.toggle('text-red-600', left <= 10);
          if (left <= 0) expire();
        };
        tick(); timer = setInterval(tick, 250);
      };
      start(secs);
      f.elements.code.oninput = () => { f.elements.code.value = f.elements.code.value.replace(/\D/g, '').slice(0, 6); if (f.elements.code.value.length === 6 && !vbtn.disabled) f.requestSubmit ? f.requestSubmit() : vbtn.click(); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        if (vbtn.disabled) return;
        const code = f.elements.code.value.trim();
        if (!/^\d{6}$/.test(code)) { err.textContent = '6 digit ka OTP daaliye'; err.classList.remove('hidden'); return; }
        vbtn.disabled = true; vbtn.textContent = 'Checking…'; err.classList.add('hidden');
        try { await post({ action: 'verify', request_id: reqId, code }); stop(); stepDone(); }
        catch (x) {
          err.textContent = x.message; err.classList.remove('hidden'); vbtn.textContent = 'Verify & Submit';
          if (x.code === 'OTP_EXPIRED' || x.code === 'OTP_LOCKED') expire(); else vbtn.disabled = false;
          if (x.code === 'NO_REQUEST') stepDetails(x.message);
          f.elements.code.select();
        }
      };
      rbtn.onclick = async () => {
        rbtn.disabled = true; err.classList.add('hidden');
        try { const r = await post({ action: 'resend', request_id: reqId }); f.elements.code.value = ''; start(r.expires_in || SECONDS); f.elements.code.focus(); }
        catch (x) { err.textContent = x.message; err.classList.remove('hidden'); }
        rbtn.disabled = false;
      };
    };

    const stepDone = (msg, unverified = false) => {
      stop();
      const chosen = plans().find((p) => p.id === form.plan);
      box.innerHTML = `<div class="text-center space-y-3 py-2">
        <div class="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center mx-auto text-3xl" aria-hidden="true">✓</div>
        <h3 class="font-head text-2xl font-extrabold">Shukriya, ${esc(form.full_name || '')}!</h3>
        <p class="text-slate-600">${esc(msg || (unverified ? 'Aapki request Pree team ko mil gayi.' : 'Aapka email verify ho gaya aur request Pree team ko mil gayi.'))}</p>
        ${chosen ? `<p class="text-sm">Plan: <b>${esc(chosen.name)}</b></p>` : ''}
        ${unverified ? '<p class="inline-block text-xs font-semibold rounded-full px-3 py-1 bg-amber-100 text-amber-800">Status: Request received · email not verified</p>' : ''}
        <p class="text-sm text-slate-500">Hum aapko <b>+91 ${esc(form.phone || '')}</b> par call / WhatsApp karke User ID aur password denge.</p>
        <button type="button" data-close-done class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Theek hai</button></div>`;
      box.querySelector('[data-close-done]').onclick = () => m.close();
    };
    stepDetails();
  };
})(window.PK);
