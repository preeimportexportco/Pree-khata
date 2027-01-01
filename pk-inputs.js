/* =====================================================================
   Pree Khata — pk-inputs.js (v64)
   Loaded right after config.js. Three small things used on every screen:
   1) Dates are written dd/mm/yyyy everywhere (PK.u.fmtDate, PK.u.dmy).
   2) Every date box shows and takes dd/mm/yyyy (the phone / PC language no longer
      decides). The real <input type="date"> stays inside (hidden) and keeps the
      yyyy-mm-dd value, so all existing code keeps reading .value as before.
      📅 opens the normal calendar.
   3) Payment "Mode" lists with an "Other" choice get a box to type the mode
      (e.g. Paytm, Adjust) — the typed word becomes the select's value.
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK || !PK.u) return;
  const u = PK.u;
  const p2 = (n) => String(n).padStart(2, '0');

  /* ---------- 1. dd/mm/yyyy ---------- */
  const toDate = (v) => {
    if (v instanceof Date) return v;
    const s = String(v || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s);
  };
  u.dmy = (v) => { if (!v) return ''; const d = toDate(v); return isNaN(d) ? String(v) : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
  u.hm = (v) => { const d = toDate(v); return isNaN(d) ? '' : d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); };
  u.fmtDate = (v) => {
    if (!v) return '—';
    const s = String(v), d = toDate(v);
    if (isNaN(d)) return s;
    return /T|\d:\d/.test(s) ? `${u.dmy(d)}, ${u.hm(d)}` : u.dmy(d);
  };
  /** dd/mm/yyyy (or d/m/yy) typed → yyyy-mm-dd, '' if not a real date */
  const parse = (t) => {
    const m = String(t || '').trim().match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/);
    if (!m) return '';
    const d = Number(m[1]), mo = Number(m[2]), y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const x = new Date(y, mo - 1, d);
    return x.getFullYear() === y && x.getMonth() === mo - 1 && x.getDate() === d ? `${y}-${p2(mo)}-${p2(d)}` : '';
  };
  u.parseDmy = parse;

  /* ---------- 2. date boxes ---------- */
  const VD = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
  function enhanceDate(inp) {
    if (inp.dataset.pkDate || inp.dataset.pkNative !== undefined || !inp.parentNode) return;
    inp.dataset.pkDate = '1';
    const cs = getComputedStyle(inp);
    const wrap = document.createElement('span');
    const full = /(^|\s)w-full(\s|$)/.test(inp.className) && !/!w-auto/.test(inp.className);
    wrap.className = 'pk-date relative ' + (full || !cs.display.startsWith('inline') ? 'block w-full' : 'inline-block align-middle');
    const txt = document.createElement('input');
    txt.type = 'text'; txt.inputMode = 'numeric'; txt.autocomplete = 'off'; txt.maxLength = 10; txt.placeholder = 'dd/mm/yyyy';
    txt.className = `${inp.className} pr-10 tabular-nums`;
    txt.setAttribute('aria-label', inp.getAttribute('aria-label') || 'Date (dd/mm/yyyy)');
    if (inp.disabled) txt.disabled = true;
    if (inp.required) { txt.required = true; inp.required = false; }
    const btn = document.createElement('button');
    btn.type = 'button'; btn.tabIndex = -1; btn.innerHTML = ICON; btn.setAttribute('aria-label', 'Calendar kholiye');
    btn.className = 'absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.append(txt, btn, inp);
    // the real date box stays (hidden, same place → the calendar opens right here)
    Object.assign(inp.style, { position: 'absolute', left: '0', bottom: '0', width: '100%', height: '100%', opacity: '0', pointerEvents: 'none' });
    inp.tabIndex = -1; inp.setAttribute('aria-hidden', 'true');
    const show = () => { const v = VD.get.call(inp); txt.value = v ? u.dmy(v) : ''; txt.setCustomValidity(''); };
    Object.defineProperty(inp, 'value', { configurable: true, get() { return VD.get.call(this); }, set(v) { VD.set.call(this, v); show(); } });
    const fire = () => { inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); };
    const put = (iso) => {
      if ((inp.min && iso && iso < inp.min) || (inp.max && iso && iso > inp.max)) { txt.setCustomValidity(`Date ${u.dmy(inp.min || '')}${inp.max ? ' – ' + u.dmy(inp.max) : ''} ke beech chahiye`); return false; }
      if (VD.get.call(inp) === iso) return true;
      VD.set.call(inp, iso); fire(); return true;
    };
    inp.addEventListener('input', show); inp.addEventListener('change', show);
    txt.addEventListener('input', () => {
      // digits only; the slashes come by themselves: 01012027 → 01/01/2027
      const v0 = txt.value, parts = v0.replace(/[^\d/]/g, '').split('/');
      if (parts.length > 1 && parts[0].length === 1) parts[0] = `0${parts[0]}`;   // "5/" → 05/
      if (parts.length > 2 && parts[1].length === 1) parts[1] = `0${parts[1]}`;   // "05/1/" → 05/01/
      const d = parts.join('').slice(0, 8);
      let raw = d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
      if (/\/$/.test(v0) && (d.length === 2 || d.length === 4)) raw += '/';
      if (raw !== txt.value) txt.value = raw;
      txt.setCustomValidity('');
      if (!raw) return;   // emptied while typing → nothing yet (filters would redraw mid-typing); blur decides
      const iso = /\d{4}$/.test(raw) ? parse(raw) : '';
      if (iso) put(iso);
    });
    txt.addEventListener('blur', () => {
      const raw = txt.value.trim();
      if (!raw) { if (VD.get.call(inp)) put(''); return; }
      const iso = parse(raw);
      if (iso && put(iso)) show(); else if (!iso) show();   // wrong date → back to the last good one
    });
    txt.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const iso = parse(txt.value); if (iso) put(iso);
      // screens that move to the next box on Enter listen on the real date box
      if ([...inp.attributes].some((a) => a.name.startsWith('data-') && a.name !== 'data-pk-date')) {
        e.preventDefault(); e.stopPropagation();
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
    });
    btn.addEventListener('click', () => { try { inp.showPicker(); } catch (e) { txt.focus(); } });
    show();
  }

  /* ---------- 3. "Other" payment mode → type it ---------- */
  const isModeSel = (s) => s && s.tagName === 'SELECT' && !!s.querySelector('option[value="other"]') && !!s.querySelector('option[value="cash"]');
  const SVD = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  /** a saved custom mode (e.g. "paytm") set by code → its own option, so it shows instead of blank */
  Object.defineProperty(HTMLSelectElement.prototype, 'value', {
    configurable: true, enumerable: SVD.enumerable, get() { return SVD.get.call(this); },
    set(v) {
      if (v && isModeSel(this) && ![...this.options].some((o) => o.value === String(v))) customOpt(this, String(v));
      SVD.set.call(this, v);
      if (this._pkMode) this._pkMode();
    },
  });
  function customOpt(sel, v) {
    let o = sel.querySelector('option[data-custom]');
    if (!o) { o = document.createElement('option'); o.dataset.custom = '1'; sel.appendChild(o); }
    o.value = v; o.textContent = v;
    return o;
  }
  function enhanceMode(sel) {
    if (sel.dataset.pkMode || !sel.parentNode) return;
    sel.dataset.pkMode = '1';
    const box = document.createElement('input');
    box.type = 'text'; box.maxLength = 30; box.autocomplete = 'off'; box.placeholder = 'Mode likhiye — jaise Paytm, Adjust';
    box.setAttribute('aria-label', 'Payment mode likhiye');
    const small = /\bh-(8|9)\b/.test(sel.className);
    box.className = small ? 'mt-1 h-9 w-full min-w-[9rem] px-2 rounded-lg border border-slate-300 text-sm bg-white' : `${PK.cls && PK.cls.input ? PK.cls.input : 'w-full h-11 px-3 rounded-xl border border-slate-300'} mt-2`;
    box.hidden = true;
    sel.insertAdjacentElement('afterend', box);
    const fire = () => { sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); };
    const sync = () => {
      const o = sel.selectedOptions && sel.selectedOptions[0];
      const custom = !!(o && o.dataset.custom), other = sel.value === 'other';
      box.hidden = !(custom || other);
      if (custom && document.activeElement !== box) box.value = o.value;
      if (other && document.activeElement !== box) box.value = '';
    };
    sel._pkMode = sync;
    sel.addEventListener('change', () => { sync(); if (sel.value === 'other') setTimeout(() => box.focus(), 20); });
    box.addEventListener('input', () => {
      const v = box.value.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 30);
      if (v) { customOpt(sel, v); SVD.set.call(sel, v); } else SVD.set.call(sel, 'other');
      fire();
    });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } });   // Enter here must not save the bill
    sync();
  }

  /* ---------- watch the page ---------- */
  function scan(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.matches && root.matches('input[type="date"]')) enhanceDate(root);
    root.querySelectorAll('input[type="date"]').forEach(enhanceDate);
    if (isModeSel(root)) enhanceMode(root);
    root.querySelectorAll('select').forEach((s) => { if (isModeSel(s)) enhanceMode(s); });
  }
  const mo = new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n); });
  const start = () => { scan(document.body); mo.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  PK.inputs = { scan, parseDmy: parse };
})(window.PK);
