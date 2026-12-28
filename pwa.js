/* =====================================================================
   Pree Khata — pwa.js (v10): install as an app on Android, iPhone and computer.
   • Android: one tap downloads the real app file (download/pree-khata.apk, package in.preetech.khata, signed by Pree Tech Software Solution)
     + install steps. (Chrome's own "Install" box stays available as a no-file option.)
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
  P.inApp = P.ios && /FBAN|FBAV|Instagram|Line\/|Snapchat|WhatsApp|LinkedInApp|Twitter/i.test(ua);    // inside another app's browser
  // iOS 26+ Safari hides Share behind ••• (its UA still says iOS 18_6, so read Safari's own "Version/26")
  const sv = (ua.match(/Version\/(\d+)/) || [])[1], ov = (ua.match(/OS (\d+)_/) || [])[1];
  P.ios26 = P.ios && (Number(sv) >= 26 || Number(ov) >= 26);

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    // v34: register straight away (not after every image/script has loaded) — store checkers like PWABuilder
    // look only for a few seconds. Cheap: the worker re-uses files the page already downloaded.
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
  }
  // v36: app shortcuts (long-press the icon) while the app is already open → switch page in the same
  // window, no reload, so a bill being typed is not lost (manifest launch_handler: focus-existing)
  if ('launchQueue' in window && window.launchQueue.setConsumer) {
    window.launchQueue.setConsumer((p) => {
      try { const u = new URL(p.targetURL); if (u.hash && u.hash !== location.hash) location.hash = u.hash; } catch (e) { /* ignore */ }
    });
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
      const shareNew = `Neeche <b>•••</b> (3 dots, address bar ke paas) dabaiye → <b>Share</b>`;
      const shareOld = `Neeche (iPad par upar) <b>Share</b> button dabaiye`;
      body = `${head}
        ${P.ios ? '' : `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Yeh steps <b>iPhone / iPad</b> par kariye — wahan Safari mein <b>${esc(site())}</b> kholiye.</p>`}
        ${P.inApp ? `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Aap kisi app (WhatsApp / Instagram) ke andar ka browser use kar rahe hain — wahan "Add to Home Screen" nahi hota. Pehle <b>Safari</b> mein kholiye: neeche/upar <b>Safari icon</b> ya <b>"Open in Safari"</b> dabaiye, ya link copy karke Safari mein paste kariye.</p>` : ''}
        ${P.ios && !P.iosSafari && !P.inApp ? `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Behtar hai <b>Safari</b> mein kholiye (Chrome mein bhi Share se ho jata hai).</p>` : ''}
        <ol class="text-[15px]">
          ${step(1, '', `Safari mein <b>${esc(site())}</b> khula ho`)}
          ${step(2, P.ios26 || !P.ios ? ICON.dots : ICON.share, P.ios26 || !P.ios ? shareNew : shareOld)}
          ${step(3, ICON.plus, 'List mein neeche jaakar <b>"Add to Home Screen"</b> dabaiye')}
          ${step(4, '', `${P.ios26 || !P.ios ? '<b>"Open as Web App"</b> ON rehne dijiye → ' : ''}upar right mein <b>"Add"</b> — home screen par <b>Pree Khata</b> icon aa jayega`)}
        </ol>
        <p class="text-xs text-slate-500 mt-1">${P.ios26 || !P.ios ? 'Purane iPhone (iOS 18 ya pehle): Share button seedha neeche hota hai.' : 'Naye iPhone (iOS 26): Share <b>•••</b> (3 dots) ke andar hota hai.'}</p>
        <button type="button" data-pwa-copy class="${PK.cls.btn} w-full mt-2 bg-white border border-slate-300 hover:bg-slate-50">🔗 Link copy (Safari mein paste karne ke liye)</button>`;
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
    const cp = m.el.querySelector('[data-pwa-copy]');
    if (cp) cp.onclick = async () => { const l = location.origin + '/'; try { await navigator.clipboard.writeText(l); PK.toast('Link copy ho gaya — Safari mein paste kariye'); } catch (e) { PK.toast(l); } };
    const now = m.el.querySelector('[data-pwa-now]');
    if (now) now.onclick = async () => { m.close(); await P.install(); };
    return m;
  }

  /* v10.3: real Android app (APK, package in.preetech.khata, signed by Pree Tech Software Solution) — one tap downloads it */
  P.APK = 'download/pree-khata.apk';
  function apkGuide() {
    const link = `${location.origin}/${P.APK}`;
    const body = `${head}
      ${P.ios ? `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2">Yeh file <b>Android</b> phone ke liye hai. iPhone par <b>iPhone app</b> button dabaiye.</p>` : ''}
      ${!P.mobile ? `<p class="text-sm bg-blue-50 border border-blue-200 rounded-xl p-3 mb-2">Computer par download ho gaya. Phone par chahiye to phone mein yeh link kholiye ya WhatsApp par bhejiye:<br><b class="break-all">${esc(link)}</b></p>` : ''}
      <ol class="text-[15px]">
        ${step(1, '', '<b>Pree-Khata.apk</b> download ho raha hai — upar / neeche notification dekhiye')}
        ${step(2, '', 'Download poora hone par file par tap kariye → <b>Install</b>')}
        ${step(3, '', 'Pehli baar phone poochhega: <b>"Is source se allow kariye"</b> → ON kariye → wapas aakar <b>Install</b>')}
        ${step(4, '', '<b>Play Protect</b> poochhe to <b>"Install anyway"</b> dabaiye — yeh aapka apna Pree Khata app hai')}
      </ol>
      <div class="grid grid-cols-2 gap-2 mt-2">
        <a href="${esc(P.APK)}" download="Pree-Khata.apk" class="${PK.cls.btn} whitespace-nowrap bg-wa text-white hover:bg-wa-dark grid place-items-center">⬇ Phir se</a>
        <button type="button" data-pwa-copy class="${PK.cls.btn} whitespace-nowrap bg-white border border-slate-300 hover:bg-slate-50">🔗 Link copy</button>
      </div>
      ${P.prompt ? '<button type="button" data-pwa-now class="w-full mt-2 text-sm font-semibold text-wa-dark underline">File ke bina — Chrome se seedha install kariye</button>' : ''}`;
    const m = PK.modal({ title: 'Android app download', body });
    const cp = m.el.querySelector('[data-pwa-copy]');
    if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link); PK.toast('Link copy ho gaya — WhatsApp par bhej sakte hain'); } catch (e) { PK.toast(link); } };
    const now = m.el.querySelector('[data-pwa-now]');
    if (now) now.onclick = async () => { m.close(); const ev = P.prompt; P.prompt = null; try { ev.prompt(); await ev.userChoice; } catch (e) { /* ignore */ } refresh(); };
    return m;
  }
  /** Android button: download the APK at once + show the install steps. */
  P.downloadApk = () => {
    if (P.installed()) { PK.toast('App pehle se khula hai'); return 'installed'; }
    if (!P.ios) { const a = document.createElement('a'); a.href = P.APK; a.download = 'Pree-Khata.apk'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 500); }
    apkGuide();
    return 'apk';
  };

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
    slot.innerHTML = `<div class="pk-app-head flex items-center gap-3 mb-1.5"><span class="h-px flex-1 bg-blue-200"></span><span class="font-head text-sm sm:text-base font-bold text-ink">App download</span><span class="h-px flex-1 bg-blue-200"></span></div>
      <div class="flex gap-2">${btn('android', 'Android app', prefAnd)}${btn('ios', 'iPhone app', prefIos)}</div>`;
    slot.querySelector('[data-pwa="android"]').onclick = () => P.downloadApk();      // v10.3: real APK file
    slot.querySelector('[data-pwa="ios"]').onclick = () => guide('ios');
  }
  function refresh() { render(document.getElementById('login-app')); }
  P.mountLogin = (scr) => render(scr.querySelector('#login-app'));
})(window.PK);
