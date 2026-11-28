/* =====================================================================
   Pree Khata — config.js
   Supabase client, shared state, helpers, DB utilities, simple router.
   Load order: config.js → whatsapp-bot.js → reports.js → eway-bill.js → admin-portal.js
   ===================================================================== */
window.PK = window.PK || {};
(function (PK) {
  'use strict';

  /* ---------- 1. Supabase credentials ---------- */
  const SUPABASE_URL = 'https://qkyznuktlhdsvymxgjua.supabase.co';
const SUPABASE_KEY = 'sb_publishable_yRC9zhU94huCvEDarFwMHQ_EmdkNW98';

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
    input: 'w-full h-11 px-3 rounded-lg border border-stone-300 bg-white text-base focus:outline-none focus:ring-2 focus:ring-wa',
    btn: 'inline-flex items-center justify-center gap-1 rounded-lg font-semibold px-4 min-h-[44px] transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-wa disabled:opacity-40 disabled:cursor-not-allowed',
    btnSm: 'inline-flex items-center justify-center rounded-lg font-semibold px-3 min-h-[36px] text-sm transition disabled:opacity-40 disabled:cursor-not-allowed',
    card: 'bg-white rounded-2xl border border-stone-200 shadow-sm',
    th: 'py-2 pr-3 text-left text-stone-500 font-semibold whitespace-nowrap',
    td: 'py-2 pr-3 align-top',
  };
  PK.badge = (tone, text) => {
    const t = { green: 'bg-emerald-100 text-emerald-800', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800', gray: 'bg-stone-200 text-stone-700', blue: 'bg-sky-100 text-sky-800' }[tone] || '';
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
        <div class="flex items-center justify-between px-5 py-3 border-b border-stone-200 no-print">
          <h3 class="font-head text-xl font-bold">${u.esc(title)}</h3>
          <button data-close class="w-10 h-10 rounded-full hover:bg-stone-100 text-2xl leading-none" aria-label="Close">×</button>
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

  /** Call a Vercel API function with the logged-in user's token. Throws Error with .details. */
  PK.api = async (name, body) => {
    const { data } = await PK.sb.auth.getSession();
    const token = data && data.session ? data.session.access_token : '';
    let r;
    try {
      r = await fetch(`${PK.API_BASE}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
    } catch (e) { const err = new Error('Server se connect nahi ho paya. Internet check kariye.'); throw err; }
    let j = {};
    try { j = await r.json(); } catch (e) { j = { error: r.status === 404 ? 'API not found — deploy the /api folder on Vercel (it does not run from a local file).' : `Server error (HTTP ${r.status})` }; }
    if (!r.ok || j.error) { const err = new Error(j.error || `HTTP ${r.status}`); err.details = j.details; err.status = r.status; throw err; }
    return j;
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
    if (!adminLoaded) adminLoaded = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'admin-portal.js?v=3'; s.onload = () => res(true); s.onerror = () => { adminLoaded = null; rej(new Error('admin-portal.js load nahi hua')); };
      document.body.appendChild(s);
    });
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
      return `<img src="${u.esc(c.logo_url)}" alt="" class="rounded-xl object-contain bg-white border border-stone-200" style="width:${size}px;height:${size}px">`;
    }
    const letter = u.esc(((c && c.business_name) || 'P').trim().charAt(0).toUpperCase());
    return `<div class="rounded-xl bg-wa text-white grid place-items-center font-head font-extrabold" style="width:${size}px;height:${size}px;font-size:${size * 0.45}px">${letter}</div>`;
  };

  /* ---------- 9. Router ---------- */
  PK.views = {};
  PK.register = (name, view) => { PK.views[name] = view; };
  let leaveFn = null;
  PK.onLeave = (fn) => { leaveFn = fn; };

  PK.show = async (name) => {
    if (name === 'admin' && PK.isAdmin() && !PK.views.admin) { try { await PK.loadAdminModule(); } catch (e) { PK.toast(e.message, 'error'); } }
    if (!PK.views[name]) name = 'bot';
    if (PK.views[name].adminOnly && !PK.isAdmin()) name = 'bot';
    if (PK.views[name].managersOnly && !PK.canManageStaff()) name = 'bot';
    if (leaveFn) { try { leaveFn(); } catch (e) {} leaveFn = null; }
    PK.state.view = name;
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    document.querySelectorAll('[data-view]').forEach((b) => {
      const on = b.dataset.view === name;
      b.setAttribute('aria-current', on ? 'page' : 'false');
      b.classList.toggle('border-wa', on); b.classList.toggle('text-wa-dark', on);
      b.classList.toggle('border-transparent', !on); b.classList.toggle('text-stone-500', !on);
    });
    const el = document.getElementById('view');
    el.innerHTML = '<div class="py-16 text-center text-stone-400">Loading…</div>';
    try { await PK.views[name].render(el); }
    catch (e) { console.error(e); el.innerHTML = `<div class="${PK.cls.card} p-6 text-red-700">Could not load this section: ${u.esc(e.message || e)}</div>`; }
  };
  PK.rerender = () => PK.show(PK.state.view);

  /* ---------- 10. Header / support banner ---------- */
  PK.renderChrome = () => {
    const c = PK.client();
    const admin = PK.isAdmin();
    document.querySelectorAll('[data-admin-only]').forEach((el) => el.classList.toggle('hidden', !admin));
    document.querySelectorAll('[data-manager-only]').forEach((el) => el.classList.toggle('hidden', !PK.canManageStaff()));
    const b = PK.state.brand || {};
    const bl = document.getElementById('brand-logo');
    if (bl) bl.innerHTML = b.logo_url && /^(https:\/\/|data:image\/)/.test(b.logo_url)
      ? `<img src="${u.esc(b.logo_url)}" alt="" class="w-9 h-9 rounded-xl object-contain bg-white border border-stone-200">`
      : '<div class="w-9 h-9 rounded-xl bg-wa text-white grid place-items-center font-head font-extrabold">P</div>';
    const bn = document.getElementById('brand-name'); if (bn) bn.textContent = b.brand_name || 'Pree Khata';
    const chip = document.getElementById('user-chip');
    if (chip && PK.state.profile) {
      const p = PK.state.profile, nm = (p.display_name || '').trim() || p.login_id;
      chip.textContent = admin ? `Super Admin · ${nm}` : `${nm} · ${PK.roleLabel(p.role)}${c ? ' · ' + c.business_name : ''}`;
      chip.title = `Logged in as ${p.login_id}`;
    }
    const pick = document.getElementById('client-picker'); if (pick) pick.classList.toggle('hidden', !admin);
    const sel = document.getElementById('client-select');
    if (sel) {
      sel.innerHTML = PK.state.clients.map((x) => `<option value="${u.esc(x.id)}">${u.esc(x.business_name)}</option>`).join('') || '<option value="">No clients yet</option>';
      if (c) sel.value = String(c.id);
    }
    const logo = document.getElementById('client-logo');
    if (logo) logo.innerHTML = c ? PK.logoHTML(c, 36) : '';
    const banner = document.getElementById('support-banner');
    if (!banner) return;
    if (PK.state.support && c) {
      banner.classList.remove('hidden');
      banner.innerHTML = `
        <div class="max-w-7xl mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-3">
          <div class="font-head font-bold text-lg">Admin Support Mode – Viewing ${u.esc(c.business_name)}</div>
          <div class="flex flex-wrap items-center gap-3">
            <button id="sb-gst" role="switch" aria-checked="${!!c.gst_enabled}" class="flex items-center gap-2 bg-orange-600/60 rounded-full pl-3 pr-1 min-h-[40px] font-semibold">
              GST ${c.gst_enabled ? 'ON' : 'OFF'}
              <span class="w-12 h-7 rounded-full relative ${c.gst_enabled ? 'bg-white' : 'bg-orange-800'}"><span class="absolute top-1 w-5 h-5 rounded-full transition-all ${c.gst_enabled ? 'left-6 bg-orange-500' : 'left-1 bg-white'}"></span></span>
            </button>
            <button id="sb-exit" class="bg-white text-orange-700 font-semibold rounded-lg px-3 min-h-[40px]">← Exit to Admin</button>
          </div>
        </div>`;
      banner.querySelector('#sb-gst').onclick = () => PK.toggleGst(c.id);
      banner.querySelector('#sb-exit').onclick = () => { PK.state.support = false; PK.renderChrome(); PK.show('admin'); };
    } else {
      banner.classList.add('hidden'); banner.innerHTML = '';
    }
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
      const { data } = await PK.sb.from('app_settings').select('brand_name,logo_url').eq('id', 1).maybeSingle();
      if (data) PK.state.brand = data;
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
    if (!PK.isAdmin()) {
      const own = PK.state.clients.find((c) => String(c.id) === String(profile.client_id));
      if (!own) {
        PK.renderChrome();
        view.innerHTML = `<div class="${PK.cls.card} p-6 max-w-xl mx-auto mt-8"><h2 class="font-head text-2xl font-bold mb-2">Account band hai</h2><p class="text-stone-600">Aapka Pree Khata plan abhi active nahi hai. Kripya Pree Khata team se sampark kariye.</p></div>`;
        return;
      }
      await PK.setClient(own.id, { rerender: false });
    } else {
      let saved = null; try { saved = localStorage.getItem('pk.client'); } catch (e) {}
      const start = PK.state.clients.find((c) => String(c.id) === saved) || PK.state.clients[0];
      if (start) await PK.setClient(start.id, { rerender: false }); else PK.renderChrome();
    }
    const want = location.hash.slice(1);
    PK.show(want || (PK.state.clientId ? 'bot' : 'admin'));
  };

  PK.boot = async () => {
    const view = document.getElementById('view');
    if (!PK.configured) {
      document.getElementById('app-shell').classList.remove('hidden');
      view.innerHTML = `<div class="${PK.cls.card} p-6 max-w-2xl mx-auto mt-8">
        <h2 class="font-head text-2xl font-bold mb-2">Supabase key missing</h2>
        <p class="text-stone-600">Open <code class="bg-stone-100 px-1 rounded">config.js</code> and replace <code class="bg-stone-100 px-1 rounded">PASTE_YOUR_SB_PUBLISHABLE_KEY_HERE</code> with your project's publishable (anon) key from Supabase → Project Settings → API.</p>
      </div>`;
      return;
    }
    document.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => PK.show(b.dataset.view)));
    const sel = document.getElementById('client-select');
    sel.onchange = () => PK.setClient(sel.value, { support: false });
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
