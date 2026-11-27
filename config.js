/* =====================================================================
   Pree Khata — config.js
   Supabase client, shared state, helpers, DB utilities, simple router.
   Load order: config.js → whatsapp-bot.js → reports.js → eway-bill.js → admin-portal.js
   ===================================================================== */
window.PK = window.PK || {};
(function (PK) {
  'use strict';

  /* ---------- 1. Supabase credentials ---------- */
  const SUPABASE_URL = const SUPABASE_URL = 'https://qkyznuktlhdsvymxgiua.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_yRC9zhU94huCvEDarFwMHQ_EmdkNW98'; // publishable / anon key only — never the service_role key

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
  };

  PK.state = {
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
    PK.state.clients = await PK.db.run(PK.sb.from('clients').select('id,business_name,owner_name,logo_url,plan_status,gst_enabled').order('business_name'));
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
    if (!PK.views[name]) name = 'bot';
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
    const c = PK.state.clients.find((x) => String(x.id) === String(id));
    if (!c) return;
    const rows = await PK.db.run(PK.sb.from('clients').update({ gst_enabled: !c.gst_enabled }).eq('id', id).select('id'));
    if (!rows.length) return PK.toast('GST change blocked — check RLS UPDATE policy on clients', 'error');
    PK.updateClientLocal(id, { gst_enabled: !c.gst_enabled });
    PK.toast(`GST ${!c.gst_enabled ? 'ON' : 'OFF'} for ${c.business_name}`);
    PK.rerender();
  };

  /* ---------- 11. Boot ---------- */
  PK.boot = async () => {
    const view = document.getElementById('view');
    if (!PK.configured) {
      view.innerHTML = `<div class="${PK.cls.card} p-6 max-w-2xl mx-auto mt-8">
        <h2 class="font-head text-2xl font-bold mb-2">Supabase key missing</h2>
        <p class="text-stone-600">Open <code class="bg-stone-100 px-1 rounded">config.js</code> and replace <code class="bg-stone-100 px-1 rounded">PASTE_YOUR_SB_PUBLISHABLE_KEY_HERE</code> with your project's publishable (anon) key from Supabase → Project Settings → API.</p>
      </div>`;
      return;
    }
    document.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => PK.show(b.dataset.view)));
    const sel = document.getElementById('client-select');
    sel.onchange = () => PK.setClient(sel.value, { support: false });
    window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== PK.state.view) PK.show(h); });

    try {
      await Promise.all([PK.loadClients(), PK.detectSaleDateType()]);
    } catch (e) {
      view.innerHTML = `<div class="${PK.cls.card} p-6 text-red-700">Could not reach Supabase: ${u.esc(e.message || e)}</div>`;
      return;
    }
    let saved = null; try { saved = localStorage.getItem('pk.client'); } catch (e) {}
    const start = PK.state.clients.find((c) => String(c.id) === saved) || PK.state.clients[0];
    if (start) await PK.setClient(start.id, { rerender: false });
    else PK.renderChrome();
    PK.show(location.hash.slice(1) || (start ? 'bot' : 'admin'));
  };
})(window.PK);
