/* =====================================================================
   Pree Khata — config.js
   Supabase client, shared state, helpers, DB utilities, simple router.
   Load order: config.js → whatsapp-bot.js → reports.js → eway-bill.js → admin-portal.js
   ===================================================================== */
window.PK = window.PK || {};
(function (PK) {
  'use strict';

  /* ---------- 1. Supabase credentials ---------- */
  const SUPABASE_URL = 'https://vwkavmngvqjrfiiksml.supabase.co';
  const SUPABASE_KEY = 'PASTE_YOUR_SB_PUBLISHABLE_KEY_HERE'; // publishable / anon key only — never the service_role key

  // Client logins use a User ID; Supabase Auth needs an email, so "sharma" becomes "sharma@<LOGIN_DOMAIN>".
  // MUST match LOGIN_EMAIL_DOMAIN in Vercel env (default below). No emails are ever sent to it.
  PK.LOGIN_DOMAIN = 'login.preekhata.app';
  PK.API_BASE = '/api';      // Vercel serverless functions

  PK.configured = !!SUPABASE_KEY && !SUPABASE_KEY.startsWith('PASTE_');
  PK.sb = PK.configured ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

  /* ---------- 2. Constants & state ---------- */
  PK.C = {
    EWAY_LIMIT: 50000,
    LOW_STOCK: 10,
    PAGE: 1000, // Supabase returns max 1000 rows per request by default
    PLANS: ['Active', 'Trial', 'Payment Due', 'Suspended'],
    UNITS: ['Bori', 'Bag', 'Dibba', 'Kg', 'Quintal', 'Ton', 'Piece', 'Litre', 'Packet', 'Peti', 'Carton', 'Box', 'Meter', 'Feet', 'Trolley', 'Hazaar'],
    GSTS: [0, 5, 12, 18, 28],
    UQCS: ['BAG', 'BOX', 'CTN', 'DOZ', 'KGS', 'LTR', 'MTR', 'NOS', 'PAC', 'PCS', 'QTL', 'ROL', 'SQF', 'SQM', 'THD', 'TON', 'OTH'],
    STATES: [[1, 'Jammu & Kashmir'], [2, 'Himachal Pradesh'], [3, 'Punjab'], [4, 'Chandigarh'], [5, 'Uttarakhand'], [6, 'Haryana'], [7, 'Delhi'], [8, 'Rajasthan'], [9, 'Uttar Pradesh'], [10, 'Bihar'], [11, 'Sikkim'], [12, 'Arunachal Pradesh'], [13, 'Nagaland'], [14, 'Manipur'], [15, 'Mizoram'], [16, 'Tripura'], [17, 'Meghalaya'], [18, 'Assam'], [19, 'West Bengal'], [20, 'Jharkhand'], [21, 'Odisha'], [22, 'Chhattisgarh'], [23, 'Madhya Pradesh'], [24, 'Gujarat'], [26, 'Dadra & Nagar Haveli and Daman & Diu'], [27, 'Maharashtra'], [29, 'Karnataka'], [30, 'Goa'], [31, 'Lakshadweep'], [32, 'Kerala'], [33, 'Tamil Nadu'], [34, 'Puducherry'], [35, 'Andaman & Nicobar'], [36, 'Telangana'], [37, 'Andhra Pradesh'], [38, 'Ladakh']],
  };
  PK.GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  PK.stateOptions = (sel) => '<option value="">— State —</option>' + PK.C.STATES.map(([c, n]) => `<option value="${c}" ${Number(sel) === c ? 'selected' : ''}>${String(c).padStart(2, '0')} · ${n}</option>`).join('');

  PK.state = {
    session: null,        // Supabase auth session
    profile: null,        // { user_id, role: 'admin'|'client', client_id, login_id }
    brand: { brand_name: 'Pree Khata', logo_url: null },  // your own logo (app_settings)
    clients: [],
    clientId: null,
    support: false,       // true when Super Admin is viewing a client
    warehouses: [],       // current client's warehouses
    items: [],            // current client's items
    parties: [],          // current client's parties
    view: 'bot',
    saleDateIsDate: false // detected: is bills.sale_date a DATE (vs TIMESTAMP)?
  };

  /* ---------- 3. Utilities ---------- */
  const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const u = PK.u = {
    esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]),
    num: (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; },
    r2: (n) => Math.round((Number(n) || 0) * 100) / 100,
    nf: (n) => nf.format(Math.round((Number(n) || 0) * 100) / 100),
    rs: (n) => '₹' + nf.format(Math.round((Number(n) || 0) * 100) / 100),
    ymd: (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; },
    today: () => u.ymd(new Date()),
    addDays: (ymd, n) => { const d = new Date(ymd + 'T00:00:00'); d.setDate(d.getDate() + n); return u.ymd(d); },
    dayKey: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : u.ymd(new Date(v))),
    fmtDate: (v) => {
      if (!v) return '—';
      const s = String(v);
      const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00') : new Date(s);
      if (isNaN(d)) return s;
      const opt = /T|\d:\d/.test(s) ? { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' } : { day: '2-digit', month: 'short', year: 'numeric' };
      return d.toLocaleString('en-IN', opt);
    },
    shortId: (id) => String(id ?? '').replace(/-/g, '').slice(0, 8).toUpperCase(),
    debounce: (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; },
    isCash: (msg) => /\b(cash|nakad|nagad|upi|paid)\b|नकद|नगद|कैश/i.test(String(msg || '')),
    inWords(num) {
      const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
      const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
      const two = (n) => (n < 20 ? a[n] : b[Math.floor(n / 10)] + (n % 10 ? ' ' + a[n % 10] : ''));
      const three = (n) => (n >= 100 ? a[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + two(n % 100) : '') : two(n));
      let r = Math.floor(num); const paise = Math.round((num - r) * 100);
      const cr = Math.floor(r / 1e7); r %= 1e7; const lk = Math.floor(r / 1e5); r %= 1e5; const th = Math.floor(r / 1000); r %= 1000;
      const s = [cr && three(cr) + ' Crore', lk && two(lk) + ' Lakh', th && two(th) + ' Thousand', r && three(r)].filter(Boolean).join(' ');
      return 'Rupees ' + (s || 'Zero') + (paise ? ' and ' + two(paise) + ' Paise' : '') + ' Only';
    },
    downloadCSV(filename, cols, rows) {
      const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const csv = [cols.map((c) => q(c.label)).join(','), ...rows.map((r) => cols.map((c) => q(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
      a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
  };

  /* ---------- 4. Shared UI classes ---------- */
  PK.cls = {
    input: 'w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-base focus:outline-none focus:ring-2 focus:ring-wa/40 focus:border-wa',
    btn: 'inline-flex items-center justify-center gap-1 rounded-xl font-semibold px-4 min-h-[44px] transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-wa disabled:opacity-40 disabled:cursor-not-allowed',
    btnSm: 'inline-flex items-center justify-center rounded-lg font-semibold px-3 min-h-[36px] text-sm transition disabled:opacity-40 disabled:cursor-not-allowed',
    card: 'bg-white rounded-2xl border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,.04),0_4px_16px_rgba(15,23,42,.04)]',
    th: 'py-2.5 pr-3 text-left text-slate-500 font-semibold text-xs uppercase tracking-wide whitespace-nowrap',
    td: 'py-2 pr-3 align-top',
  };
  PK.badge = (tone, text) => {
    const t = { green: 'bg-emerald-100 text-emerald-800', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800', gray: 'bg-slate-200 text-slate-700', blue: 'bg-sky-100 text-sky-800' }[tone] || '';
    return `<span class="inline-block px-2 py-0.5 rounded-full text-xs font-bold whitespace-nowrap ${t}">${u.esc(text)}</span>`;
  };
  PK.planBadge = (p) => PK.badge({ Active: 'green', Trial: 'blue', 'Payment Due': 'amber', Suspended: 'red' }[p] || 'gray', p || '—');

  /* ---------- 5. Toast & modal ---------- */
  PK.toast = (msg, type = 'ok') => {
    const box = document.getElementById('toasts'); if (!box) return;
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.className = `pointer-events-auto rounded-xl px-4 py-3 shadow-xl text-sm text-white max-w-[92vw] ${type === 'error' ? 'bg-red-600' : type === 'warn' ? 'bg-amber-600' : 'bg-ink'}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), type === 'error' ? 6000 : 3500);
  };

  PK.modal = ({ title, body, wide = false }) => {
    const root = document.getElementById('modal-root');
    const wrap = document.createElement('div');
    wrap.className = 'fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 overflow-y-auto modal-wrap';
    wrap.innerHTML = `
      <div class="bg-white rounded-2xl shadow-2xl w-full ${wide ? 'max-w-3xl' : 'max-w-md'} my-6" role="dialog" aria-modal="true">
        <div class="flex items-center justify-between px-5 py-3 border-b border-slate-200 no-print">
          <h3 class="font-head text-xl font-bold">${u.esc(title)}</h3>
          <button data-close class="w-10 h-10 rounded-full hover:bg-slate-100 text-2xl leading-none" aria-label="Close">×</button>
        </div>
        <div class="p-5" data-body>${body}</div>
      </div>`;
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    root.appendChild(wrap);
    const first = wrap.querySelector('[data-body] input, [data-body] select, [data-body] textarea');
    if (first) setTimeout(() => first.focus(), 30);
    return { el: wrap.querySelector('[data-body]'), close };
  };

  /** Confirmation popup → resolves true/false. */
  PK.confirm = ({ title = 'Pakka?', html = '', okLabel = 'Haan, delete kariye', danger = true } = {}) => new Promise((resolve) => {
    const m = PK.modal({ title, body: `<div class="space-y-4"><div class="text-sm">${html}</div><div class="flex gap-2"><button data-ok class="${PK.cls.btn} flex-1 ${danger ? 'bg-red-600 hover:bg-red-700' : 'bg-wa hover:bg-wa-dark'} text-white">${okLabel}</button><button data-no class="${PK.cls.btn} bg-slate-100">Cancel</button></div></div>` });
    let done = false; const fin = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    m.el.querySelector('[data-ok]').onclick = () => fin(true);
    m.el.querySelector('[data-no]').onclick = () => fin(false);
    const wrap = m.el.closest('.modal-wrap'); if (wrap) wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) { done = true; resolve(false); } });
  });

  /* ---------- 6. Event bus ---------- */
  const handlers = {};
  PK.on = (ev, fn) => ((handlers[ev] = handlers[ev] || []).push(fn));
  PK.emit = (ev, data) => (handlers[ev] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

  /* ---------- 7. Database helpers ---------- */
  PK.db = {
    /** Await a Supabase query; toast + throw on error. */
    async run(query) {
      const { data, error } = await query;
      if (error) {
        console.error(error);
        PK.toast(error.message || 'Database error', 'error');
        throw error;
      }
      return data;
    },
    /** Fetch every page of a query (build() must return a fresh query each call). */
    async all(build, max = 50000) {
      const out = [];
      for (let from = 0; from < max; from += PK.C.PAGE) {
        const rows = await PK.db.run(build().range(from, from + PK.C.PAGE - 1));
        out.push(...rows);
        if (rows.length < PK.C.PAGE) break;
      }
      return out;
    },
    /**
     * Safely add `delta` to a numeric column using compare-and-swap, so two
     * people billing at once can't overwrite each other's stock/udhaar.
     * opts.min  → refuse if result would go below min (stock)
     * opts.clamp → clamp result at min instead of refusing (udhaar payments)
     */
    async adjust(table, id, col, delta, opts = {}) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const row = await PK.db.run(PK.sb.from(table).select(col).eq('id', id).single());
        const cur = u.num(row[col]);
        let next = u.r2(cur + delta);
        if (opts.min !== undefined && next < opts.min) {
          if (opts.clamp) next = opts.min;
          else { const err = new Error(`Not enough ${col}: only ${u.nf(cur)} available`); PK.toast(err.message, 'error'); throw err; }
        }
        let q = PK.sb.from(table).update({ [col]: next }).eq('id', id);
        q = row[col] === null ? q.is(col, null) : q.eq(col, row[col]);
        const upd = await PK.db.run(q.select('id'));
        if (upd.length) return next;
        const again = await PK.db.run(PK.sb.from(table).select(col).eq('id', id).single());
        if (String(again[col]) === String(row[col])) {
          const err = new Error(`Update on "${table}" was blocked — check the table's RLS UPDATE policy.`);
          PK.toast(err.message, 'error'); throw err;
        }
      }
      const err = new Error('Record is busy, please try again'); PK.toast(err.message, 'error'); throw err;
    },
  };

  /**
   * Call a Vercel API function (/api/<name>) as the logged-in user.
   * Always sends the FRESH access token: getSession() auto-refreshes an expired token;
   * on a 401 we force refreshSession() once and retry. Throws Error with .details / .status.
   */
  PK.freshToken = async (force = false) => {
    let session = null;
    if (force) { const { data } = await PK.sb.auth.refreshSession(); session = data && data.session; }
    if (!session) { const { data } = await PK.sb.auth.getSession(); session = data && data.session; }
    if (session && session.expires_at && session.expires_at * 1000 < Date.now() + 30e3 && !force) {
      const { data } = await PK.sb.auth.refreshSession(); if (data && data.session) session = data.session;
    }
    if (session) PK.state.session = session;
    return session ? session.access_token : '';
  };
  PK.api = async (name, body) => {
    const call = async (token) => {
      let r;
      try {
        r = await fetch(`${PK.API_BASE}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
      } catch (e) { const err = new Error('Server se connect nahi ho paya. Internet check kariye.'); err.status = 0; throw err; }
      let j = {};
      try { j = await r.json(); } catch (e) { j = { error: r.status === 404 ? 'API not found — deploy the /api folder on Vercel (it does not run from a local file).' : `Server error (HTTP ${r.status})` }; }
      return { r, j };
    };
    let token = await PK.freshToken();
    if (!token) { const err = new Error('Login session nahi mila — dobara login kariye.'); err.status = 401; throw err; }
    let { r, j } = await call(token);
    if (r.status === 401) {                       // token rejected → refresh once and retry
      token = await PK.freshToken(true);
      if (token) ({ r, j } = await call(token));
    }
    if (!r.ok || j.error) {
      const err = new Error(j.error || `HTTP ${r.status}`); err.details = j.details; err.status = r.status; err.code = j.code;
      throw err;
    }
    return j;
  };

  /** Shows the server configuration check (api/health) in a modal. */
  PK.serverCheck = async () => {
    const m = PK.modal({ title: 'Server check', body: '<p class="text-slate-500">Checking…</p>' });
    let token = ''; try { token = await PK.freshToken(); } catch (e) {}
    let j;
    try { const r = await fetch(`${PK.API_BASE}/health`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}' }); j = await r.json(); }
    catch (e) { j = { checks: [{ name: 'API reachable', ok: false, detail: 'Could not reach /api/health — is the /api folder deployed on Vercel?' }] }; }
    m.el.innerHTML = `<ul class="space-y-2">${(j.checks || []).map((c) => `<li class="flex gap-2 items-start"><span class="mt-0.5 font-bold ${c.ok ? 'text-emerald-600' : c.optional ? 'text-amber-600' : 'text-red-600'}">${c.ok ? '✓' : c.optional ? '!' : '✕'}</span><div><div class="font-semibold">${u.esc(c.name)}</div>${c.detail ? `<div class="text-sm ${!c.ok && c.optional ? 'text-amber-800' : 'text-slate-600'}">${u.esc(c.detail)}</div>` : ''}</div></li>`).join('')}</ul>
      <p class="text-xs text-slate-500 mt-4">Vercel mein environment variable badalne ke baad <b>Redeploy</b> zaroor kariye.</p>`;
  };

  PK.role = () => (PK.state.profile ? PK.state.profile.role : null);   // 'admin' | 'client' (shop owner) | 'staff'
  PK.isAdmin = () => PK.role() === 'admin';
  PK.isOwner = () => PK.role() === 'client';
  PK.isStaff = () => PK.role() === 'staff';
  PK.canManageStaff = () => PK.isAdmin() || PK.isOwner();
  PK.roleLabel = (r) => ({ admin: 'Super Admin', client: 'Shop Owner', staff: 'Staff' }[r] || r);
  /** Name stamped on bills (the database trigger stamps the same value server-side). */
  PK.myName = () => { const p = PK.state.profile || {}; return `${(p.display_name || '').trim() || p.login_id || ''} (${p.role === 'client' ? 'owner' : p.role || ''})`; };

  /** Admin-only code is loaded only after an admin logs in — never shipped to clients/staff. */
  let adminLoaded = null;
  PK.loadAdminModule = () => {
    if (!PK.isAdmin()) return Promise.resolve(false);
    const load = (src) => new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = `${src}?v=4`; s.onload = () => res(true); s.onerror = () => rej(new Error(`${src} load nahi hua`));
      document.body.appendChild(s);
    });
    if (!adminLoaded) adminLoaded = Promise.all([load('admin-portal.js'), load('appearance.js')]).catch((e) => { adminLoaded = null; throw e; });
    return adminLoaded;
  };

  /** sale_date may be DATE or TIMESTAMP — detect once and format accordingly. */
  PK.detectSaleDateType = async () => {
    try {
      const { data } = await PK.sb.from('bills').select('sale_date').not('sale_date', 'is', null).limit(1);
      if (data && data[0]) PK.state.saleDateIsDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data[0].sale_date));
    } catch (e) { /* keep default */ }
  };
  PK.saleDateNow = () => (PK.state.saleDateIsDate ? u.today() : new Date().toISOString());
  /** Returns [gte, lt] values for a local from→to (inclusive) date range. */
  PK.dateBounds = (from, to) => {
    const end = u.addDays(to, 1);
    if (PK.state.saleDateIsDate) return [from, end];
    return [new Date(from + 'T00:00:00').toISOString(), new Date(end + 'T00:00:00').toISOString()];
  };

  /* ---------- 8. Client context ---------- */
  PK.client = () => PK.state.clients.find((c) => String(c.id) === String(PK.state.clientId)) || null;
  PK.whName = (id, list = PK.state.warehouses) => (list.find((w) => String(w.id) === String(id)) || {}).name || '—';

  PK.loadClients = async () => {
    PK.state.clients = await PK.db.run(PK.sb.from('clients').select('*').order('business_name'));
    return PK.state.clients;
  };

  PK.loadClientData = async () => {
    const id = PK.state.clientId;
    if (!id) { PK.state.warehouses = []; PK.state.items = []; PK.state.parties = []; return; }
    const [w, i, p] = await Promise.all([
      PK.db.run(PK.sb.from('warehouses').select('*').eq('client_id', id).order('name')),
      PK.db.all(() => PK.sb.from('items').select('*').eq('client_id', id).order('name')),
      PK.db.all(() => PK.sb.from('parties').select('*').eq('client_id', id).order('name')),
    ]);
    PK.state.warehouses = w; PK.state.items = i; PK.state.parties = p;
  };

  PK.setClient = async (id, { support = false, rerender = true } = {}) => {
    if (!PK.isAdmin()) { id = PK.state.profile ? PK.state.profile.client_id : null; support = false; }
    else support = !!id;
    PK.state.clientId = id;
    PK.state.support = support;
    try { localStorage.setItem('pk.client', String(id)); } catch (e) {}
    await PK.loadClientData();
    PK.renderChrome();
    PK.emit('client:changed', PK.client());
    if (rerender) PK.rerender();
  };

  PK.updateClientLocal = (id, patch) => {
    PK.state.clients = PK.state.clients.map((c) => (String(c.id) === String(id) ? { ...c, ...patch } : c));
    PK.renderChrome();
  };

  PK.logoHTML = (c, size = 40) => {
    if (c && c.logo_url && /^(https:\/\/|data:image\/)/.test(c.logo_url)) {
      return `<img src="${u.esc(c.logo_url)}" alt="" class="rounded-xl object-contain bg-white border border-slate-200" style="width:${size}px;height:${size}px">`;
    }
    const letter = u.esc(((c && c.business_name) || 'P').trim().charAt(0).toUpperCase());
    return `<div class="rounded-xl bg-wa text-white grid place-items-center font-head font-extrabold" style="width:${size}px;height:${size}px;font-size:${size * 0.45}px">${letter}</div>`;
  };

  /* ---------- 9. Router ---------- */
  PK.views = {};
  PK.register = (name, view) => { PK.views[name] = view; };
  let leaveFn = null;
  PK.onLeave = (fn) => { leaveFn = fn; };
  // views that need a selected shop (admin must "Login as Client" first)
  const CLIENT_VIEWS = ['bot', 'stock', 'parties', 'eway', 'staff'];

  PK.show = async (name) => {
    if ((name === 'admin' || name === 'appearance') && PK.isAdmin() && !PK.views[name]) { try { await PK.loadAdminModule(); } catch (e) { PK.toast(e.message, 'error'); } }
    if (!PK.views[name]) name = PK.isAdmin() && !PK.state.clientId ? 'admin' : 'bot';
    if (PK.views[name].adminOnly && !PK.isAdmin()) name = 'bot';
    if (PK.views[name].managersOnly && !PK.canManageStaff()) name = 'bot';
    if ((name === 'admin' || name === 'appearance') && PK.isAdmin() && PK.state.clientId) {   // admin pages leave client view
      PK.state.clientId = null; PK.state.support = false; PK.state.warehouses = []; PK.state.items = []; PK.state.parties = [];
      try { localStorage.removeItem('pk.client'); } catch (e) {}
      PK.renderChrome(); PK.emit('client:changed', null);
    }
    if (leaveFn) { try { leaveFn(); } catch (e) {} leaveFn = null; }
    PK.state.view = name;
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-current', b.dataset.view === name ? 'page' : 'false'));
    PK.emit('view:changed', name);
    const el = document.getElementById('view');
    if (PK.isAdmin() && !PK.state.clientId && CLIENT_VIEWS.includes(name)) {
      el.innerHTML = `<div class="${PK.cls.card} p-8 max-w-xl mx-auto mt-6 text-center">
        <h2 class="font-head text-2xl font-bold mb-2">Pehle ek client chuniye</h2>
        <p class="text-slate-600 mb-4">Super Admin Panel mein kisi bhi client ki row par <b>Login as Client</b> dabaiye.</p>
        <button data-go-admin class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">Open Super Admin Panel</button></div>`;
      el.querySelector('[data-go-admin]').onclick = () => PK.show('admin');
      return;
    }
    el.innerHTML = '<div class="py-16 text-center text-slate-400">Loading…</div>';
    try { await PK.views[name].render(el); }
    catch (e) { console.error(e); el.innerHTML = `<div class="${PK.cls.card} p-6 text-red-700">Could not load this section: ${u.esc(e.message || e)}</div>`; }
  };
  PK.rerender = () => PK.show(PK.state.view);

  /** Super Admin: jump straight into a client's portal (no password needed — admin RLS). */
  PK.loginAsClient = async (id, view = 'bot') => {
    if (!PK.isAdmin()) return;
    await PK.setClient(id, { support: true, rerender: false });
    window.scrollTo(0, 0);
    PK.show(view);
  };
  PK.backToAdmin = () => {
    PK.state.clientId = null; PK.state.support = false;
    PK.state.warehouses = []; PK.state.items = []; PK.state.parties = [];
    try { localStorage.removeItem('pk.client'); } catch (e) {}
    PK.renderChrome(); PK.emit('client:changed', null);
    PK.show('admin');
  };

  /* ---------- 10. Header / sidebar / banner ---------- */
  const initials = (s) => String(s || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  PK.renderChrome = () => {
    const c = PK.client();
    const admin = PK.isAdmin();
    document.querySelectorAll('[data-admin-only]').forEach((el) => el.classList.toggle('hidden', !admin));
    document.querySelectorAll('[data-manager-only]').forEach((el) => el.classList.toggle('hidden', !PK.canManageStaff()));
    const b = PK.state.brand || {};
    const bl = document.getElementById('brand-logo');
    if (bl) bl.innerHTML = b.logo_url && /^(https:\/\/|data:image\/)/.test(b.logo_url)
      ? `<img src="${u.esc(b.logo_url)}" alt="" class="w-10 h-10 rounded-xl object-contain bg-white border border-slate-200">`
      : '<div class="w-10 h-10 rounded-xl bg-wa text-white grid place-items-center font-head font-extrabold text-lg">P</div>';
    const bn = document.getElementById('brand-name'); if (bn) bn.textContent = b.brand_name || 'Pree Khata';
    const p = PK.state.profile;
    if (p) {
      const nm = (p.display_name || '').trim() || p.login_id;
      const un = document.getElementById('user-name'); if (un) un.textContent = nm;
      const ur = document.getElementById('user-role'); if (ur) ur.textContent = admin ? 'Super Admin' : `${PK.roleLabel(p.role)}${c ? ' · ' + c.business_name : ''}`;
      const ua = document.getElementById('user-avatar'); if (ua) ua.textContent = initials(nm);
      const pill = document.getElementById('user-pill'); if (pill) pill.title = `Logged in as ${p.login_id}`;
    }
    const sideShop = document.getElementById('side-shop');
    if (sideShop) sideShop.innerHTML = c ? `<div class="flex items-center gap-2">${PK.logoHTML(c, 32)}<div class="min-w-0"><div class="text-xs text-slate-500">${admin ? 'Viewing shop' : 'Your shop'}</div><div class="font-semibold text-sm truncate">${u.esc(c.business_name)}</div></div></div>` : (admin ? '<div class="text-xs text-slate-500">Koi shop select nahi</div>' : '');
    const banner = document.getElementById('support-banner');
    if (!banner) return;
    if (admin && PK.state.support && c) {
      banner.classList.remove('hidden');
      banner.innerHTML = `
        <div class="px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2 font-semibold"><span class="inline-block w-2 h-2 rounded-full bg-white animate-pulse"></span>Viewing as ${u.esc(c.business_name)}</div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="sb-gst" role="switch" aria-checked="${!!c.gst_enabled}" class="flex items-center gap-2 bg-white/15 hover:bg-white/25 rounded-full pl-3 pr-1 min-h-[38px] text-sm font-semibold">
              GST ${c.gst_enabled ? 'ON' : 'OFF'}
              <span class="w-11 h-6 rounded-full relative ${c.gst_enabled ? 'bg-white' : 'bg-orange-800'}"><span class="absolute top-1 w-4 h-4 rounded-full transition-all ${c.gst_enabled ? 'left-6 bg-orange-500' : 'left-1 bg-white'}"></span></span>
            </button>
            <button id="sb-exit" class="bg-white text-orange-700 font-semibold rounded-lg px-3 min-h-[38px] text-sm">← Back to Super Admin</button>
          </div>
        </div>`;
      banner.querySelector('#sb-gst').onclick = () => PK.toggleGst(c.id);
      banner.querySelector('#sb-exit').onclick = PK.backToAdmin;
    } else {
      banner.classList.add('hidden'); banner.innerHTML = '';
    }
    PK.emit('chrome:rendered');
  };

  PK.toggleGst = async (id) => {
    if (!PK.isAdmin()) return PK.toast('Sirf admin GST badal sakta hai', 'warn');
    const c = PK.state.clients.find((x) => String(x.id) === String(id));
    if (!c) return;
    const rows = await PK.db.run(PK.sb.from('clients').update({ gst_enabled: !c.gst_enabled }).eq('id', id).select('id'));
    if (!rows.length) return PK.toast('GST change blocked — check RLS UPDATE policy on clients', 'error');
    PK.updateClientLocal(id, { gst_enabled: !c.gst_enabled });
    PK.toast(`GST ${!c.gst_enabled ? 'ON' : 'OFF'} for ${c.business_name}`);
    PK.rerender();
  };

  /* ---------- 11. Boot (login → profile → app) ---------- */
  PK.loadBrand = async () => {
    try {
      const { data } = await PK.sb.from('app_settings').select('*').eq('id', 1).maybeSingle();
      if (data) { PK.state.brand = { brand_name: data.brand_name, logo_url: data.logo_url }; PK.state.appearance = data.appearance || {}; if (PK.theme) PK.theme.apply(data.appearance || {}); }
    } catch (e) { /* keep default brand */ }
  };

  PK.startApp = async () => {
    const view = document.getElementById('view');
    const uid = PK.state.session.user.id;
    const { data: profile, error } = await PK.sb.from('profiles').select('*').eq('user_id', uid).maybeSingle();
    if (error || !profile) {
      await PK.sb.auth.signOut();
      return PK.auth.showLogin('Is login ka Pree Khata account nahi mila. Admin se sampark kariye.');
    }
    PK.state.profile = profile;
    if (PK.isAdmin()) { try { await PK.loadAdminModule(); } catch (e) { PK.toast(e.message, 'error'); } }
    document.getElementById('app-shell').classList.remove('hidden');
    document.getElementById('auth-screen').classList.add('hidden');
    try {
      await Promise.all([PK.loadClients(), PK.detectSaleDateType(), PK.loadBrand()]);
    } catch (e) {
      view.innerHTML = `<div class="${PK.cls.card} p-6 text-red-700">Could not load data: ${u.esc(e.message || e)}</div>`;
      return;
    }
    const want = location.hash.slice(1);
    if (!PK.isAdmin()) {
      const own = PK.state.clients.find((c) => String(c.id) === String(profile.client_id));
      if (!own) {
        PK.renderChrome();
        view.innerHTML = `<div class="${PK.cls.card} p-6 max-w-xl mx-auto mt-8"><h2 class="font-head text-2xl font-bold mb-2">Account band hai</h2><p class="text-slate-600">Aapka plan abhi active nahi hai. Kripya Pree Khata team se sampark kariye.</p></div>`;
        return;
      }
      await PK.setClient(own.id, { rerender: false });
      PK.show(want && want !== 'admin' ? want : 'bot');
    } else {
      // admin resumes the shop he was viewing (if any), otherwise lands on the Super Admin Panel
      let saved = null; try { saved = localStorage.getItem('pk.client'); } catch (e) {}
      const start = PK.state.clients.find((c) => String(c.id) === saved);
      if (start) await PK.setClient(start.id, { support: true, rerender: false }); else PK.renderChrome();
      PK.show(want || (start ? 'bot' : 'admin'));
    }
  };

  PK.boot = async () => {
    const view = document.getElementById('view');
    if (!PK.configured) {
      document.getElementById('app-shell').classList.remove('hidden');
      view.innerHTML = `<div class="${PK.cls.card} p-6 max-w-2xl mx-auto mt-8">
        <h2 class="font-head text-2xl font-bold mb-2">Supabase key missing</h2>
        <p class="text-slate-600">Open <code class="bg-slate-100 px-1 rounded">config.js</code> and replace <code class="bg-slate-100 px-1 rounded">PASTE_YOUR_SB_PUBLISHABLE_KEY_HERE</code> with your project's publishable key from Supabase → Project Settings → API Keys.</p>
      </div>`;
      return;
    }
    document.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { PK.emit('nav:click'); PK.show(b.dataset.view); }));
    window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (PK.state.profile && h && h !== PK.state.view) PK.show(h); });

    PK.sb.auth.onAuthStateChange((event, session) => {
      PK.state.session = session;
      if (event === 'SIGNED_OUT' && PK.state.profile) { PK.state.profile = null; PK.state.clients = []; PK.auth.showLogin(); }
    });
    await PK.loadBrand();
    const { data } = await PK.sb.auth.getSession();
    PK.state.session = data.session;
    if (!data.session) return PK.auth.showLogin();
    await PK.startApp();
  };
})(window.PK);
