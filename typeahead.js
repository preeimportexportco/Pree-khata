/* =====================================================================
   Pree Khata — typeahead.js (v12.1) · Marg-style suggestions while typing
   Any <input data-ta="party|item|wh"> shows a list under it:
     1. names that START with what was typed ("pr" → Preetam Traders, Pradeep…)
     2. names with a WORD starting with it ("tra" → Preetam Traders)
     3. names that contain it anywhere
   ↑ ↓ move · Enter / tap picks · Esc closes. Picking fills the box and fires
   a "pk-pick" event { kind, id, name } on the input (the screen decides what to do).
   Works on boxes drawn later (chat cards) — one listener on the document.
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (s) => PK.u.esc(s);
  const MAX = 8;
  const SRC = {
    party: () => (PK.state.parties || []).map((p) => ({ id: p.id, name: p.name, sub: [p.phone, Number(p.udhaar_balance) > 0 ? `udhaar ${PK.u.rs(p.udhaar_balance)}` : ''].filter(Boolean).join(' · ') })),
    item: () => (PK.state.items || []).map((i) => ({ id: i.id, name: i.name, sub: `${PK.u.rs(i.rate)} / ${i.unit || ''} · stock ${PK.u.nf(i.stock)}${PK.whName ? ` · ${PK.whName(i.warehouse_id)}` : ''}` })),
    bill: () => [...SRC.party().map((x) => ({ ...x, id: `p${x.id}`, sub: `party${x.sub ? ` · ${x.sub}` : ''}` })), ...SRC.item().map((x) => ({ ...x, id: `i${x.id}`, sub: `item · ${x.sub}` }))],
    wh: () => (PK.state.warehouses || []).map((w) => ({ id: w.id, name: w.name, sub: `${(PK.state.items || []).filter((i) => String(i.warehouse_id) === String(w.id)).length} items` })),
  };
  /** ranked matches for a typed text */
  function rank(kind, text) {
    const q = String(text || '').trim().toLowerCase();
    const all = (SRC[kind] ? SRC[kind]() : []).filter((x) => x.name);
    if (!q) return kind === 'wh' ? all.slice(0, MAX) : [];
    const out = [];
    for (const x of all) {
      const n = String(x.name).toLowerCase();
      const r = n.startsWith(q) ? 0 : n.split(/[\s\-./()]+/).some((w) => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : -1;
      if (r >= 0) out.push({ ...x, r });
    }
    // 4. sounds-alike (spelling mistakes: "kil" → "Kill Nail") — only to fill up the list
    const P = PK.parser;
    if (out.length < MAX && q.length >= 3 && P && P.itemScore && kind !== 'wh') {
      for (const x of all) if (!out.some((o) => o.id === x.id) && (P.itemScore(q, x.name) || 0) >= 0.55) out.push({ ...x, r: 3 });
    }
    return out.sort((a, b) => a.r - b.r || String(a.name).localeCompare(String(b.name))).slice(0, MAX);
  }
  PK.typeaheadRank = rank;

  let box = null, cur = null, list = [], at = -1, picking = false;
  function close() { if (box) box.remove(); box = null; cur = null; list = []; at = -1; }
  function hl(name, q) {
    const n = String(name), i = n.toLowerCase().indexOf(String(q || '').trim().toLowerCase());
    if (!q || i < 0) return esc(n);
    return `${esc(n.slice(0, i))}<b class="text-emerald-700">${esc(n.slice(i, i + q.trim().length))}</b>${esc(n.slice(i + q.trim().length))}`;
  }
  function open(inp) {
    const kind = inp.dataset.ta;
    list = rank(kind, inp.value);
    if (!list.length) { close(); return; }
    if (!box || cur !== inp) {
      if (box) box.remove();
      box = document.createElement('div');
      box.setAttribute('role', 'listbox'); box.dataset.taBox = kind;
      box.className = 'absolute left-0 right-0 z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-emerald-300 bg-white shadow-xl text-sm';
      const host = inp.closest('[data-ta-host]') || inp.parentElement;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.appendChild(box);
      cur = inp;
      inp.setAttribute('aria-expanded', 'true');
    }
    at = Math.min(at, list.length - 1);
    const label = { party: 'Party', item: 'Item', wh: 'Godown', bill: 'Party / item' }[kind] || '';
    box.innerHTML = `<div class="px-3 py-1 text-[11px] font-semibold text-slate-500 bg-emerald-50 sticky top-0">${esc(label)} — ${list.length} mile</div>${list.map((x, k) => `
      <button type="button" role="option" data-ta-i="${k}" aria-selected="${k === at}" class="w-full text-left px-3 py-2 border-t border-slate-100 flex items-baseline justify-between gap-2 ${k === at ? 'bg-emerald-100' : 'hover:bg-emerald-50'}">
        <span class="min-w-0 break-words">${hl(x.name, inp.value)}</span>${x.sub ? `<span class="text-[11px] text-slate-500 text-right flex-none max-w-[55%]">${esc(x.sub)}</span>` : ''}</button>`).join('')}`;
  }
  function pick(k) {
    const x = list[k], inp = cur;
    if (!x || !inp) return;
    inp.value = x.name;
    close();
    picking = true; try { inp.dispatchEvent(new Event('input', { bubbles: true })); } finally { picking = false; }
    inp.dispatchEvent(new CustomEvent('pk-pick', { bubbles: true, detail: { kind: inp.dataset.ta, id: x.id, name: x.name } }));
  }
  document.addEventListener('input', (e) => { const t = e.target; if (!picking && t && t.dataset && t.dataset.ta) { at = -1; open(t); } }, true);
  document.addEventListener('focusin', (e) => { const t = e.target; if (t && t.dataset && t.dataset.ta) { at = -1; open(t); } });
  document.addEventListener('keydown', (e) => {
    if (!box || e.target !== cur) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % list.length; open(cur); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = at <= 0 ? list.length - 1 : at - 1; open(cur); }
    else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); e.stopPropagation(); pick(at); }
    else if (e.key === 'Escape') close();
  }, true);
  // mousedown (not click) so the box does not lose focus first
  document.addEventListener('mousedown', (e) => {
    const b = e.target.closest && e.target.closest('[data-ta-i]');
    if (b && box && box.contains(b)) { e.preventDefault(); pick(Number(b.dataset.taI)); return; }
    if (box && !box.contains(e.target) && e.target !== cur) close();
  });
  document.addEventListener('touchend', (e) => {
    const b = e.target.closest && e.target.closest('[data-ta-i]');
    if (b && box && box.contains(b)) { e.preventDefault(); pick(Number(b.dataset.taI)); }
  }, { passive: false });
  PK.typeahead = { rank, close };
})(window.PK);
