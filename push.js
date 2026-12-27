/* =====================================================================
   Pree Khata — push.js (v37) · phone notifications (Android notification panel, computers, iPhone app)
   • "Allow notifications": once per phone — asks the browser, then saves this phone on the server.
   • Bell menu → switch ON / OFF + "Test bhejo". A small one-time ask after login (snooze 7 days).
   • The phone always belongs to whoever is logged in on it: re-linked on every app open, removed at Logout.
   • A staff member saves a bill → the server tells the shop owner (server checks it is really theirs).
   • Every app open → the server's automatic checks (new version, plan ending) — cheap, once per open.
   • A tap on a notification opens the right page (the app worker sends us the page to show).
   ===================================================================== */
(function (PK) {
  if (!PK) return;
  const P = (PK.push = {});
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const installed = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const SNOOZE = 'pk.push.snooze';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  P.supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext !== false;
  P.permission = () => (window.Notification ? Notification.permission : 'unsupported');
  P.iosNeedsInstall = () => ios && !installed();
  const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
  const sameKey = (sub, key) => { try { const a = new Uint8Array(sub.options.applicationServerKey); const b = b64(key); return a.length === b.length && a.every((x, i) => x === b[i]); } catch (e) { return true; } };
  const device = () => `${/Android/i.test(ua) ? 'Android' : ios ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : 'Device'} · ${/Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'}${installed() ? ' (app)' : ''}`;
  const reg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('App worker ready nahi — page ek baar refresh kariye')), 8000))]);
  P.current = async () => { if (!P.supported()) return null; try { return await (await reg()).pushManager.getSubscription(); } catch (e) { return null; } };
  P.isOn = async () => P.permission() === 'granted' && !!(await P.current());

  /** subscribe this phone (or re-link it to the logged-in person) */
  async function link(ask) {
    if (!P.supported()) throw new Error(P.iosNeedsInstall() ? 'iPhone par pehle Share → "Add to Home Screen" se app install kariye, phir app kholkar notifications chalu kariye.' : 'Is browser mein notifications nahi chalte — Chrome ya app use kariye.');
    let perm = P.permission();
    if (perm === 'default' && ask) perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications block hain — phone Settings → Apps → Chrome / Pree Khata → Notifications ON kariye, phir dobara try kariye.' : 'Notifications allow nahi kiye.');
    const { public_key } = await PK.api('security', { action: 'push_key' });
    const r = await reg();
    let sub = await r.pushManager.getSubscription();
    if (sub && !sameKey(sub, public_key)) { try { await sub.unsubscribe(); } catch (e) { /* ignore */ } sub = null; }
    if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(public_key) });
    await PK.api('security', { action: 'push_subscribe', sub: sub.toJSON(), device: device() });
    try { localStorage.removeItem(SNOOZE); } catch (e) { /* ignore */ }
    return true;
  }
  P.enable = async () => { await link(true); hideAsk(); PK.toast && PK.toast('🔔 Notifications chalu — is phone par khabar aayegi'); };
  P.disable = async () => {
    const s = await P.current();
    if (s) { try { await PK.api('security', { action: 'push_unsubscribe', endpoint: s.endpoint }); } catch (e) { /* ignore */ } try { await s.unsubscribe(); } catch (e) { /* ignore */ } }
    PK.toast && PK.toast('Notifications band — is phone par ab nahi aayengi');
  };
  P.test = async () => { const r = await PK.api('security', { action: 'push_test' }); if (!r.sent) throw new Error('Is login ka koi phone notifications ke liye juda nahi'); return r; };

  /* ---------- once per app open, after login ---------- */
  let started = false;
  async function start() {
    if (started || !PK.state.profile) return;
    started = true;
    PK.api('security', { action: 'push_tick' }).catch(() => {});
    if (P.supported() && P.permission() === 'granted') { link(false).catch(() => {}); return; }   // keep the phone linked to whoever is logged in
    // v39: no card of our own — the phone's OWN "Allow notifications?" pop-up opens on the first tap after login
    // (browsers only allow that pop-up after a tap). Android Play Store app: Android shows its own pop-up the same way.
    if (P.supported() && P.permission() === 'default' && !snoozed()) {
      const once = () => {
        document.removeEventListener('pointerup', once, true); document.removeEventListener('keyup', once, true);
        link(true).then(() => PK.toast && PK.toast('🔔 Notifications chalu — bill, plan aur update ki khabar notification bar mein aayegi'))
          .catch(() => { if (P.permission() === 'default') snooze(); });     // closed without choosing → ask again after 3 days
      };
      document.addEventListener('pointerup', once, true); document.addEventListener('keyup', once, true);
    }
  }
  PK.on('chrome:rendered', start);

  /* staff bill → shop owner gets a notification (the server checks it is really this person's bill) */
  PK.on('bill:saved', (d) => {
    if (!d || !d.invoice_no || !PK.state.profile || PK.state.profile.role !== 'staff') return;
    PK.api('security', { action: 'push_bill', invoice_no: String(d.invoice_no) }).catch(() => {});
  });

  /* Logout → this phone stops getting this person's notifications (the browser permission stays) */
  if (PK.auth && PK.auth.logout) {
    const orig = PK.auth.logout;
    PK.auth.logout = async (...a) => {
      try { const s = await Promise.race([P.current(), new Promise((r) => setTimeout(() => r(null), 1500))]); if (s) await Promise.race([PK.api('security', { action: 'push_unsubscribe', endpoint: s.endpoint }), new Promise((r) => setTimeout(r, 2000))]); } catch (e) { /* ignore */ }
      return orig(...a);
    };
  }

  /* tap on a notification while the app is open → show that page */
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.pk === 'nav' && e.data.hash && PK.state.profile) location.hash = e.data.hash; });

  const snoozed = () => { try { const t = Number(localStorage.getItem(SNOOZE) || 0); return !!t && Date.now() - t < 3 * 864e5; } catch (e) { return false; } };
  const snooze = () => { try { localStorage.setItem(SNOOZE, String(Date.now())); } catch (e) { /* ignore */ } };

  /* ---------- (old v37 card — no longer shown; kept only so the bell's "Chalu karo" button logic stays one place) ---------- */
  function hideAsk() { const el = document.getElementById('pk-push-ask'); if (el) el.remove(); }
  function maybeAsk() {
    if (!P.supported() || P.permission() !== 'default') return;
    try { const t = Number(localStorage.getItem(SNOOZE) || 0); if (t && Date.now() - t < 7 * 864e5) return; } catch (e) { /* ignore */ }
    if (document.getElementById('pk-push-ask')) return;
    const role = PK.state.profile.role;
    const what = role === 'admin' ? 'app updates aur apne bheje messages' : role === 'client' ? 'staff ke bill, wallet, plan aur app updates' : 'app updates aur Pree Khata team ke messages';
    const el = document.createElement('div');
    el.id = 'pk-push-ask';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Phone notifications');
    el.className = 'fixed z-[60] left-3 right-3 top-20 sm:left-auto sm:right-4 sm:w-[380px] rounded-2xl border border-slate-200 bg-white shadow-2xl p-4';
    el.innerHTML = `<div class="flex gap-3"><div class="text-2xl leading-none">🔔</div><div class="flex-1 min-w-0">
        <div class="font-bold">Phone par notifications chahiye?</div>
        <div class="text-sm text-slate-600 mt-0.5">${esc(what)} — seedha phone ke notification panel mein, app band ho tab bhi.</div>
        <div class="flex flex-wrap gap-2 mt-3"><button type="button" data-push-yes class="${(PK.cls && PK.cls.btnSm) || ''} bg-wa text-white hover:bg-wa-dark">Haan, chalu karo</button>
        <button type="button" data-push-later class="${(PK.cls && PK.cls.btnSm) || ''} bg-slate-100 hover:bg-slate-200">Baad mein</button></div></div></div>`;
    document.body.appendChild(el);
  }
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-push-later]')) { try { localStorage.setItem(SNOOZE, String(Date.now())); } catch (x) { /* ignore */ } hideAsk(); return; }
    const yes = e.target.closest('[data-push-yes],[data-push-on]');
    if (yes) { yes.disabled = true; try { await P.enable(); } catch (x) { PK.toast ? PK.toast(x.message, 'error') : alert(x.message); hideAsk(); } finally { yes.disabled = false; bellRow(); } return; }
    if (e.target.closest('[data-push-off]')) { await P.disable(); bellRow(); return; }
    const t = e.target.closest('[data-push-test]');
    if (t) { t.disabled = true; try { const r = await P.test(); PK.toast && PK.toast(`Test bheja — ${r.sent} device par`); } catch (x) { PK.toast && PK.toast(x.message, 'error'); } finally { t.disabled = false; } return; }
    if (e.target.closest('#bell-btn')) setTimeout(bellRow, 0);
  });

  /* ---------- the switch inside the bell menu ---------- */
  async function bellRow() {
    const p = document.getElementById('bell-panel');
    if (!p || p.classList.contains('hidden')) return;
    let row = p.querySelector('#pk-push-row');
    if (!row) { row = document.createElement('div'); row.id = 'pk-push-row'; row.className = 'px-4 py-3 border-b border-slate-100 bg-slate-50 text-sm'; const head = p.firstElementChild; if (head) head.after(row); else p.prepend(row); }
    const btn = (attr, label, tone) => `<button type="button" ${attr} class="${(PK.cls && PK.cls.btnSm) || ''} ${tone}">${label}</button>`;
    let html;
    if (!P.supported()) html = P.iosNeedsInstall() ? '📱 <b>iPhone:</b> Share → "Add to Home Screen" se app install kariye — app ke andar notifications chalu ho jayenge.' : '🔕 Is browser mein phone notifications nahi chalte.';
    else if (P.permission() === 'denied') html = '🔕 <b>Notifications block hain.</b> Phone Settings → Apps → Chrome / Pree Khata → Notifications ON kariye.';
    else if (await P.isOn()) html = `<div class="flex flex-wrap items-center gap-2"><span class="font-semibold text-emerald-700">🔔 Phone notifications: ON</span><span class="flex gap-2 ml-auto">${btn('data-push-test', 'Test bhejo', 'bg-white border border-slate-200 hover:bg-slate-100')}${btn('data-push-off', 'Band karo', 'bg-white border border-slate-200 hover:bg-slate-100')}</span></div>`;
    else html = `<div class="flex flex-wrap items-center gap-2"><span>🔕 Phone notifications band</span>${btn('data-push-on', 'Chalu karo', 'bg-wa text-white hover:bg-wa-dark ml-auto')}</div>`;
    row.innerHTML = html;
  }
})(window.PK);
