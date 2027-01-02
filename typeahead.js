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
    supplier: () => (PK.state.suppliers || []).map((x) => ({ id: x.id, name: x.name, sub: [x.phone, Number(x.due_inr) > 0 ? `dena ${PK.u.rs(x.due_inr)}` : '', Number(x.due_cny) > 0 ? `dena ¥${PK.u.nf(x.due_cny)}` : ''].filter(Boolean).join(' · ') })),   // v55
    wh: () => (PK.state.warehouses || []).map((w) => ({ id: w.id, name: w.name, sub: `${(PK.state.items || []).filter((i) => String(i.warehouse_id) === String(w.id)).length} items` })),
  };
  /* v15: "same word" match — "deep moisturizing vaseline" ↔ "Vaseline", "vasline" ↔ "Vaseline" (1 letter off),
     but NOT "Eyeliner" ↔ "Vaseline" (only some letters alike). 0 = no match. */
  const words = (t) => String(t || '').toLowerCase().split(/[^a-z0-9\u0900-\u097f]+/).filter(Boolean);
  function lev(a, b, cap) {
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i]; let best = i;
      for (let j = 1; j <= b.length; j++) { row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, row[j]); }
      if (best > cap) return cap + 1;
      prev = row;
    }
    return prev[b.length];
  }
  function wordMatch(query, name) {
    const q = String(query || '').trim().toLowerCase(), n = String(name || '').trim().toLowerCase();
    if (!q || !n) return 0;
    if (q === n) return 1;
    if (n.startsWith(q) || (q.startsWith(n) && n.length >= 3)) return 0.95;
    const qw = words(q).filter((w) => w.length >= 3), nw = words(n).filter((w) => w.length >= 3);
    let s = 0;
    for (const a of qw) for (const b of nw) {
      if (a === b) s = Math.max(s, 0.9);
      else if (b.startsWith(a) || a.startsWith(b)) s = Math.max(s, 0.85);
      else if (a.length >= 5 && b.length >= 5 && a[0] === b[0] && lev(a, b, a.length >= 8 && b.length >= 8 ? 2 : 1) <= (a.length >= 8 && b.length >= 8 ? 2 : 1)) s = Math.max(s, 0.75);
    }
    return s;
  }
  PK.wordMatch = wordMatch;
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
    // 4. v15: a whole WORD matches ("deep moisturizing vaseline" → Vaseline, "vasline" → Vaseline) — not loose look-alikes
    if (out.length < MAX && q.length >= 3) {
      for (const x of all) if (!out.some((o) => o.id === x.id) && wordMatch(q, x.name) > 0) out.push({ ...x, r: 3 });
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
    /* v57: a box with data-ta-new offers “+ Naya item: <what was typed>” when no name matches exactly */
    const typed = String(inp.value || '').trim();
    if (inp.dataset.taNew !== undefined && typed.length >= 2 && !list.some((x) => String(x.name).trim().toLowerCase() === typed.toLowerCase())) list = [...list, { id: '__new', name: typed, isNew: true }];
    if (!list.length) { close(); return; }
    if (!box || cur !== inp) {
      if (box) box.remove();
      box = document.createElement('div');
      box.setAttribute('role', 'listbox'); box.dataset.taBox = kind;
      box.className = 'absolute left-0 right-0 z-50 mt-1 max-h-52 overflow-y-auto overscroll-contain rounded-xl border border-emerald-300 bg-white shadow-xl text-sm';
      const host = inp.closest('[data-ta-host]') || inp.parentElement;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.appendChild(box);
      cur = inp;
      inp.setAttribute('aria-expanded', 'true');
    }
    at = Math.min(at, list.length - 1);
    const label = { party: 'Party', item: 'Item', wh: 'Godown', bill: 'Party / item', supplier: 'Supplier' }[kind] || '';
    const found = list.filter((x) => !x.isNew).length;
    const canEdit = inp.dataset.taNew !== undefined && (kind === 'item' ? !!(PK.itemTools && PK.itemTools.edit) : kind === 'party' && !!(PK.partyTools && PK.partyTools.edit));   // v63: ✏️ edit on bill forms · v67 + parties
    box.innerHTML = `<div class="px-3 py-1 text-[11px] font-semibold text-slate-500 bg-emerald-50 sticky top-0">${esc(label)} — ${found} mile</div>${list.map((x, k) => x.isNew ? `
      <button type="button" role="option" data-ta-i="${k}" aria-selected="${k === at}" class="w-full text-left px-3 py-2.5 border-t border-slate-200 font-semibold text-wa-dark ${k === at ? 'bg-blue-100' : 'bg-blue-50 hover:bg-blue-100'}">${kind === 'party' ? '+ Nayi party' : `+ Naya ${esc(label.toLowerCase())}`}: “${esc(x.name)}” add karo</button>` : `
      <div role="option" data-ta-i="${k}" aria-selected="${k === at}" class="w-full text-left px-3 py-2 border-t border-slate-100 flex items-center justify-between gap-2 cursor-pointer select-none ${k === at ? 'bg-emerald-100' : 'hover:bg-emerald-50'}">
        <span class="min-w-0 break-words flex-1">${hl(x.name, inp.value)}</span>${x.sub ? `<span class="text-[11px] text-slate-500 text-right flex-none max-w-[50%]">${esc(x.sub)}</span>` : ''}${canEdit ? `<span role="button" tabindex="-1" data-ta-edit="${k}" title="${kind === 'party' ? 'Yeh party' : 'Yeh item'} edit karo" aria-label="${esc(x.name)} edit karo" class="flex-none ml-1 px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100">✏️ Edit</span>` : ''}</div>`).join('')}`;
  }
  function pick(k) {
    const x = list[k], inp = cur;
    if (!x || !inp) return;
    if (x.isNew) { close(); inp.dispatchEvent(new CustomEvent('pk-new', { bubbles: true, detail: { kind: inp.dataset.ta, name: x.name } })); return; }
    inp.value = x.name;
    close();
    picking = true; try { inp.dispatchEvent(new Event('input', { bubbles: true })); } finally { picking = false; }
    inp.dispatchEvent(new CustomEvent('pk-pick', { bubbles: true, detail: { kind: inp.dataset.ta, id: x.id, name: x.name } }));
  }
  /* v63: ✏️ Edit on a list row → the item's edit form; after saving, that item goes into the row */
  function editAt(k) {
    const x = list[k], inp = cur;
    if (!x || !inp || x.isNew) return;
    const isParty = inp.dataset.ta === 'party', tools = isParty ? PK.partyTools : PK.itemTools, pool = () => (isParty ? PK.state.parties : PK.state.items) || [];
    if (!tools) return;
    const it = pool().find((i) => String(i.id) === String(x.id)); if (!it) return;
    close();
    tools.edit(it, () => {
      const fresh = pool().find((i) => String(i.id) === String(it.id)) || it;
      if (!document.body.contains(inp)) return;
      inp.value = fresh.name;
      picking = true; try { inp.dispatchEvent(new Event('input', { bubbles: true })); } finally { picking = false; }
      inp.dispatchEvent(new CustomEvent('pk-pick', { bubbles: true, detail: { kind: inp.dataset.ta, id: fresh.id, name: fresh.name } }));
    });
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
    const ed = e.target.closest && e.target.closest('[data-ta-edit]');
    if (ed && box && box.contains(ed)) { e.preventDefault(); editAt(Number(ed.dataset.taEdit)); return; }
    const b = e.target.closest && e.target.closest('[data-ta-i]');
    if (b && box && box.contains(b)) { e.preventDefault(); pick(Number(b.dataset.taI)); return; }
    if (box && !box.contains(e.target) && e.target !== cur) close();
  });
  document.addEventListener('touchend', (e) => {
    const ed = e.target.closest && e.target.closest('[data-ta-edit]');
    if (ed && box && box.contains(ed)) { e.preventDefault(); editAt(Number(ed.dataset.taEdit)); return; }
    const b = e.target.closest && e.target.closest('[data-ta-i]');
    if (b && box && box.contains(b)) { e.preventDefault(); pick(Number(b.dataset.taI)); }
  }, { passive: false });
  PK.typeahead = { rank, close };
})(window.PK);
