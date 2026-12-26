/* =====================================================================
   Pree Khata — session-guard.js  (v6)   ⚠ load BEFORE config.js
   "Always sign in": a login lives only inside the browser TAB where it was made.
   • A shared link (WhatsApp etc.), a new tab, another browser or device → login screen.
   • Refreshing the same tab keeps you logged in.
   • A duplicated tab (right-click → Duplicate) is detected and asked to sign in too.
   Works by giving Supabase per-tab storage (sessionStorage) — config.js is not changed.
   ===================================================================== */
(function () {
  'use strict';
  // 1. Remove old "remember me" logins saved by earlier versions (localStorage).
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && /^sb-.+-auth-token/.test(k)) localStorage.removeItem(k);
    }
  } catch (e) { /* storage blocked */ }

  // 2. One id per tab.
  const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  let tab = null;
  try { tab = sessionStorage.getItem('pk.tab'); if (!tab) { tab = newId(); sessionStorage.setItem('pk.tab', tab); } } catch (e) { tab = newId(); }
  const key = () => `pk-auth-${tab}`;
  window.PK_TAB = tab;

  // v30 "Remember me": a ticked login is kept in this browser (all tabs, after closing) until Logout.
  const REM = 'pk.remember', RKEY = 'pk-auth-remember';
  const remembered = () => { try { return localStorage.getItem(REM) === '1'; } catch (e) { return false; } };
  const store = {
    getItem(k) { try { return remembered() ? localStorage.getItem(RKEY) : sessionStorage.getItem(k); } catch (e) { return null; } },
    setItem(k, v) { try { if (remembered()) { localStorage.setItem(RKEY, v); sessionStorage.removeItem(k); } else sessionStorage.setItem(k, v); } catch (e) { /* storage full / blocked */ } },
    removeItem(k) { try { sessionStorage.removeItem(k); localStorage.removeItem(RKEY); } catch (e) { /* ignore */ } },
  };
  window.PK_REMEMBER = {
    get: remembered,
    /** Call BEFORE signing in: on = keep the login after the window closes. */
    set(on) { try { if (on) localStorage.setItem(REM, '1'); else { localStorage.removeItem(REM); localStorage.removeItem(RKEY); } } catch (e) { /* ignore */ } },
  };

  // 3. Supabase client → per-tab storage (or the remembered login).
  const lib = window.supabase;
  if (lib && typeof lib.createClient === 'function' && !lib.__pkGuard) {
    const orig = lib.createClient.bind(lib);
    lib.createClient = (url, k, opts = {}) => orig(url, k, {
      ...opts,
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, ...(opts.auth || {}), storage: store, storageKey: remembered() ? RKEY : key() },
    });
    lib.__pkGuard = true;
  }

  // 4. Duplicated tab? (it copies sessionStorage) → forget the copied login and start fresh.
  try {
    const ch = new BroadcastChannel('pk-tabs');
    ch.onmessage = (ev) => { if (ev.data && ev.data.q === tab) ch.postMessage({ a: tab }); };
    let dup = false;
    const listen = (ev) => {
      if (dup || !ev.data || ev.data.a !== tab) return;
      dup = true;
      try { sessionStorage.removeItem(key()); tab = newId(); sessionStorage.setItem('pk.tab', tab); } catch (e) { /* ignore */ }
      location.reload();
    };
    ch.addEventListener('message', listen);
    ch.postMessage({ q: tab });
  } catch (e) { /* old browser: duplicates simply keep the login */ }
})();
