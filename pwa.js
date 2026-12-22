/* =====================================================================
   Pree Khata — pwa.js (v10): install as an app on Android, iPhone and computer.
   • Android / computer (Chrome, Edge, Samsung): one tap → the browser's own "Install" box.
   • iPhone / iPad: Apple allows no install button, so a step-by-step guide (Share → Add to Home Screen).
   • Shown on the login page; hidden when it is already open as the installed app.
   The app always loads the newest version from the internet (sw.js keeps only an offline page).
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (PK.u && PK.u.esc) || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const P = (PK.pwa = { prompt: null });
  const ua = navigator.userAgent || '';
  P.ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  P.android = /Android/i.test(ua);
  P.mobile = P.ios || P.android || /Mobi/i.test(ua);
  P.installed = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  P.iosSafari = P.ios && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {}); });
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); P.prompt = e; refresh(); });
  window.addEventListener('appinstalled', () => { P.prompt = null; if (PK.toast) PK.toast('✓ App install ho gaya — home screen par "Pree Khata" icon dekhiye'); refresh(); });

  const ICON = {
    phone: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>',
    down: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>',
    dots: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#2563eb" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
    plus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>',
  };
  const step = (n, icon, html) => `<li class="flex items-start gap-3 py-2"><span class="w-7 h-7 rounded-full bg-wa text-white text-sm font-bold grid place-items-center flex-none">${n}</span><span class="flex-1 pt-0.5">${html}</span>${icon ? `<span class="flex-none w-9 h-9 rounded-xl bg-blue-50 grid place-items-center">${icon}</span>` : ''}</li>`;
  const site = () => location.origin.replace(/^https?:\/\//, '');
  const head = `<div class="flex items-center gap-3 mb-2"><img src="icons/icon-192.png" alt="" width="52" height="52" class="rounded-2xl border border-slate-200"><div><div class="font-head font-extrabold text-lg leading-tight">Pree Khata app</div><div class="text-xs text-slate-500">Home screen par icon · bilkul app jaisa · free</div></div></div>`;

  function guide(kind) {
    let body;
    if (kind === 'ios') {
      body = `${head}
        ${P.ios ? '' : `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Yeh steps <b>iPhone / iPad</b> par kariye — wahan Safari mein <b>${esc(site())}</b> kholiye.</p>`}
        ${P.ios && !P.iosSafari ? `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Behtar hai <b>Safari</b> mein kholiye (Chrome mein bhi Share se ho jata hai).</p>` : ''}
        <ol class="text-[15px]">
          ${step(1, '', `Safari mein <b>${esc(site())}</b> khula ho`)}
          ${step(2, ICON.share, 'Neeche (iPad par upar) <b>Share</b> button dabaiye')}
          ${step(3, ICON.plus, 'List mein neeche jaakar <b>"Add to Home Screen"</b> dabaiye')}
          ${step(4, '', 'Upar right mein <b>"Add"</b> dabaiye — home screen par <b>Pree Khata</b> icon aa jayega')}
        </ol>`;
    } else {
      body = `${head}
        ${P.ios ? `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Aap iPhone par hain — <b>iPhone</b> wale steps dekhiye.</p>` : ''}
        ${!P.mobile && !P.ios ? `<p class="text-sm bg-blue-50 border border-blue-200 rounded-xl p-3 mb-2">Phone par: <b>Chrome</b> mein <b>${esc(site())}</b> kholiye, phir yeh steps.</p>` : ''}
        <ol class="text-[15px]">
          ${step(1, '', `<b>Chrome</b> mein <b>${esc(site())}</b> kholiye`)}
          ${step(2, ICON.dots, 'Upar right mein <b>⋮</b> (3 dots) dabaiye')}
          ${step(3, ICON.plus, '<b>"Install app"</b> ya <b>"Add to Home screen"</b> dabaiye')}
          ${step(4, '', '<b>Install</b> dabaiye — home screen par <b>Pree Khata</b> icon aa jayega')}
        </ol>
        ${P.prompt ? `<button type="button" data-pwa-now class="${PK.cls.btn} w-full mt-2 bg-wa text-white hover:bg-wa-dark">Abhi install kariye</button>` : ''}`;
    }
    const m = PK.modal({ title: kind === 'ios' ? 'iPhone par app' : 'Android par app', body });
    const now = m.el.querySelector('[data-pwa-now]');
    if (now) now.onclick = async () => { m.close(); await P.install(); };
    return m;
  }

  /** Android / computer: the browser's own install box when allowed, else the guide. */
  P.install = async () => {
    if (P.installed()) { PK.toast('App pehle se install hai'); return 'installed'; }
    if (P.prompt) {
      const ev = P.prompt; P.prompt = null;
      try { ev.prompt(); const r = await ev.userChoice; refresh(); return r && r.outcome; } catch (e) { /* fall through to guide */ }
    }
    guide('android'); return 'guide';
  };
  P.guide = guide;

  function render(slot) {
    if (!slot) return;
    if (P.installed()) { slot.innerHTML = ''; slot.classList.add('hidden'); return; }
    slot.classList.remove('hidden');
    const btn = (id, label, on) => `<button type="button" data-pwa="${id}" class="flex-1 inline-flex items-center justify-center gap-1.5 h-10 rounded-xl border text-sm font-bold transition ${on ? 'bg-wa text-white border-wa hover:bg-wa-dark' : 'bg-white text-ink border-slate-300 hover:bg-slate-50'}">${ICON.phone}${label}${ICON.down}</button>`;
    const prefIos = P.ios, prefAnd = !P.ios;
    slot.innerHTML = `<div class="flex items-center gap-3 mb-1.5"><span class="h-px flex-1 bg-blue-200"></span><span class="font-head text-sm sm:text-base font-bold text-ink">App download</span><span class="h-px flex-1 bg-blue-200"></span></div>
      <div class="flex gap-2">${btn('android', 'Android', prefAnd)}${btn('ios', 'iPhone', prefIos)}</div>`;
    slot.querySelector('[data-pwa="android"]').onclick = () => P.install();
    slot.querySelector('[data-pwa="ios"]').onclick = () => guide('ios');
  }
  function refresh() { render(document.getElementById('login-app')); }
  P.mountLogin = (scr) => render(scr.querySelector('#login-app'));
})(window.PK);
