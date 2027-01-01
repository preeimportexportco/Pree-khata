/* =====================================================================
   Pree Khata — manual-bill.js  (v53)
   AI ⇄ Manual switch for shopkeepers and staff.
   • AI side  → the voice / chat billing screen (all AI features, as before)
   • Manual   → Marg-style bill screen: party, item rows (search while typing), qty, rate,
                payment, Save / Save + Print — no AI, no AI charge. Live Bills below keeps
                Edit / Delete / Print / Collect for full control.
   Keyboard: Enter = next box · Ctrl+S or F2 = Save · Ctrl+P = Save + Print
   The unsaved bill is kept on this phone (survives Back / app restart).
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const { esc, rs, nf, num, r2 } = PK.u;
  const M = (PK.manual = {});
  const uid = () => (PK.state.profile && PK.state.profile.id) || 'x';
  const modeKey = () => `pk.mode.${uid()}`;
  const draftKey = () => `pk.manual.${uid()}.${PK.state.clientId || 'x'}`;

  M.on = () => { try { return localStorage.getItem(modeKey()) === 'manual'; } catch (e) { return false; } };
  M.set = (manual) => { try { localStorage.setItem(modeKey(), manual ? 'manual' : 'ai'); } catch (e) { /* storage blocked */ } };

  /** the AI ⇄ Manual pill (drawn in the shop hero) */
  M.toggleHTML = () => {
    const man = M.on();
    return `<div class="flex items-center gap-2">
      <span class="text-xs opacity-80">Billing</span>
      <button type="button" data-mode-toggle role="switch" aria-checked="${man}" aria-label="${man ? 'Manual billing chalu — AI par jane ke liye dabaiye' : 'AI billing chalu — Manual par jane ke liye dabaiye'}"
        title="${man ? 'Manual (bina AI) — AI par jane ke liye dabaiye' : 'AI (bolo / likho) — Manual par jane ke liye dabaiye'}"
        class="relative h-10 w-[104px] rounded-full bg-black/15 border border-white/50 font-bold text-sm flex items-center px-1 select-none">
        <span class="absolute top-1 ${man ? 'left-1' : 'left-[62px]'} w-8 h-8 rounded-full bg-white shadow transition-all"></span>
        <span class="relative flex-1 text-center ${man ? 'opacity-0' : ''}">AI</span>
        <span class="relative flex-1 text-center ${man ? '' : 'opacity-0'}">Manual</span>
      </button></div>`;
  };

  /* ---------------- draft (kept on this phone) ---------------- */
  let D = null;                         // { party, partyId, billNo, pay, paid, mode, rows: [{ itemId, name, qty, rate }] }
  const blank = () => ({ party: '', partyId: '', billNo: '', pay: 'full', paid: '', mode: 'cash', cur: 'INR', fx: (PK.purchase && PK.purchase.lastFx()) || '', rows: [{ itemId: '', name: '', qty: '', rate: '' }] });
  const CNY = () => false;   // v57: ¥ bills removed from the screens (Preetam, 1 Jan 2027)
  const money = (v) => (PK.money ? PK.money(v, CNY() ? 'CNY' : 'INR') : rs(v));
  const sym = () => (CNY() ? '¥' : '₹');
  const defRate = (it) => { if (!(num(it.rate) > 0)) return ''; if (!CNY()) return String(num(it.rate)); const fx = num(D.fx); return fx > 0 ? String(r2(num(it.rate) / fx)) : ''; };
  const loadDraft = () => { try { const o = JSON.parse(localStorage.getItem(draftKey()) || 'null'); return o && Array.isArray(o.rows) ? o : null; } catch (e) { return null; } };
  const saveDraft = () => { try { localStorage.setItem(draftKey(), JSON.stringify(D)); } catch (e) { /* ignore */ } };
  const clearDraft = () => { try { localStorage.removeItem(draftKey()); } catch (e) { /* ignore */ } };
  M.dirty = () => !!(D && (D.party.trim() || D.rows.some((r) => r.itemId || String(r.name).trim())));

  const itemOf = (id) => (PK.state.items || []).find((i) => String(i.id) === String(id)) || null;
  const partyOf = (name) => (PK.state.parties || []).find((p) => p.name.trim().toLowerCase() === String(name || '').trim().toLowerCase()) || null;
  const gstOn = () => !!(PK.client() || {}).gst_enabled && !CNY();
  const lineCalc = (r) => {
    const it = itemOf(r.itemId), qty = num(r.qty), rate = num(r.rate), taxable = r2(qty * rate);
    const pct = gstOn() && it ? num(it.gst_percent) : 0, tax = r2((taxable * pct) / 100);
    return { it, qty, rate, taxable, pct, tax, total: r2(taxable + tax) };
  };

  /** v64: "Becho" on the Stock page → this item goes into the manual sale bill (qty box ready) */
  M.addItem = (it) => {
    if (!it) return;
    D = D && D.shop === PK.state.clientId ? D : { ...blank(), ...(loadDraft() || {}), shop: PK.state.clientId };
    let i = D.rows.findIndex((r) => String(r.itemId) === String(it.id));
    if (i < 0) {
      const row = { itemId: String(it.id), name: it.name, qty: '', rate: defRate(it) };
      i = D.rows.findIndex((r) => !r.itemId && !String(r.name).trim());
      if (i >= 0) D.rows[i] = row; else { D.rows.push(row); i = D.rows.length - 1; }
    }
    saveDraft();
    M._focus = String(it.id);
    M.set(true);
    if (PK.purchase && PK.purchase.setTab) PK.purchase.setTab('sale');
    PK.show('bot');
  };

  /** draws the manual bill screen into el · env.onSaved() refreshes Live Bills */
  M.mount = (el, env = {}) => {
    D = D && D.shop === PK.state.clientId ? D : { ...blank(), ...(loadDraft() || {}), shop: PK.state.clientId };
    const c = PK.client() || {}, G = gstOn();
    const btnBase = PK.cls.btn;
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 grid place-items-center text-lg" aria-hidden="true">🧾</div>
          <div><h2 class="font-head text-lg font-bold leading-tight">Manual Bill</h2><div class="text-xs text-slate-500">Bina AI · Enter = agla box · Ctrl+S / F2 = Save</div></div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" data-mb="payin" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 border border-emerald-200">💰 Payment mila</button>
          <button type="button" data-mb="newitem" class="${PK.cls.btnSm} bg-white border border-slate-300">+ Naya item</button>
          <button type="button" data-mb="go-stock" class="${PK.cls.btnSm} bg-white border border-slate-300">📦 Stock</button>
          <button type="button" data-mb="go-parties" class="${PK.cls.btnSm} bg-white border border-slate-300">👥 Parties</button>
        </div>
      </div>
      <form data-mform class="space-y-3" autocomplete="off">
        <div class="grid sm:grid-cols-12 gap-3">
          <label class="block sm:col-span-6"><span class="block text-sm font-semibold text-slate-600 mb-1">Party / Customer</span>
            <div class="relative" data-ta-host><input data-mf="party" data-ta="party" enterkeyhint="next" class="${PK.cls.input}" placeholder="Naam likhiye — list aayegi (nayi party bhi chalegi)" value="${esc(D.party)}"></div>
            <span data-party-info class="block text-xs mt-1 text-slate-500"></span></label>
          <label class="block sm:col-span-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Bill No. <span class="font-normal text-slate-400">(apne aap · badal sakte hain)</span></span>
            <input data-mf="billNo" maxlength="30" autocomplete="off" autocapitalize="characters" class="${PK.cls.input} font-mono" value="${esc(D.billNo)}" placeholder="apne aap"></label>
          <label class="block sm:col-span-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Payment</span>
            <select data-mf="pay" class="${PK.cls.input}"><option value="full">Poora mila</option><option value="udhaar">Sab udhaar</option><option value="part">Kuch mila</option></select></label>
          <label class="block sm:col-span-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Mobile <span class="font-normal text-slate-400">(optional)</span></span>
            <input data-mf="pphone" inputmode="numeric" maxlength="14" autocomplete="off" class="${PK.cls.input}" value="${esc(D.pphone || '')}" placeholder="10 digit"></label>
          <label class="block sm:col-span-9"><span class="block text-sm font-semibold text-slate-600 mb-1">Party ka address <span class="font-normal text-slate-400">(optional)</span></span>
            <input data-mf="paddr" maxlength="200" autocomplete="off" class="${PK.cls.input}" value="${esc(D.paddr || '')}" placeholder="Dukaan / ghar ka pata, shahar"></label>
        </div>
        <div data-part class="grid grid-cols-2 sm:grid-cols-4 gap-3 ${D.pay === 'udhaar' ? 'hidden' : ''}">
          <label class="block ${D.pay === 'part' ? '' : 'hidden'}" data-paidbox><span class="block text-sm font-semibold text-slate-600 mb-1">Kitna mila ${sym()}</span><input data-mf="paid" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}" value="${esc(D.paid)}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Mode</span><select data-mf="mode" class="${PK.cls.input}"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select></label>
          <div class="col-span-2 self-end text-sm text-slate-600 pb-3" data-part-left></div>
        </div>
        <div>
          <div class="hidden sm:flex items-end gap-2 pb-1 border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-500">
            <span class="w-6">#</span><span class="flex-1">Item</span><span class="w-24">Qty</span><span class="w-28">Rate ${sym()}</span>${G ? '<span class="w-12">GST</span>' : ''}<span class="w-28 text-right">Amount</span><span class="w-9"></span></div>
          <div data-rows></div>
        </div>
        <button type="button" data-mb="addrow" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark border border-blue-200">+ Aur item (Enter)</button>
        <div class="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-3">
          <div class="text-sm text-slate-600 space-y-0.5" data-sum></div>
          <div class="text-right"><div class="text-xs text-slate-500">Kul / Total</div><div class="font-head text-3xl font-extrabold" data-total>${money(0)}</div><div class="text-xs text-slate-500" data-inr></div></div>
        </div>
        <p data-err class="text-sm text-red-700 font-semibold hidden" role="alert"></p>
        <div class="flex flex-wrap gap-2">
          <button type="submit" data-save class="${btnBase} bg-wa text-white hover:bg-wa-dark flex-1 min-w-[140px]">Save Bill</button>
          <button type="button" data-mb="saveprint" class="${btnBase} bg-ink text-white hover:bg-slate-700">Save + Print</button>
          <button type="button" data-mb="clear" class="${btnBase} bg-white border border-slate-300 text-slate-700">Clear</button>
        </div>
      </form>`;
    const f = el.querySelector('[data-mform]'), body = el.querySelector('[data-rows]'), err = el.querySelector('[data-err]');
    const F = (k) => f.querySelector(`[data-mf="${k}"]`);
    F('pay').value = D.pay; F('mode').value = D.mode || 'cash';
    const showErr = (t) => { err.textContent = t || ''; err.classList.toggle('hidden', !t); };

    const drawRows = () => {
      body.innerHTML = D.rows.map((r, i) => {
        const L = lineCalc(r), H = rowHint(r, L);
        return `<div class="flex flex-wrap sm:flex-nowrap items-start gap-x-2 gap-y-1.5 py-2 border-b border-slate-100" data-r="${i}">
          <span class="order-1 w-6 pt-2.5 text-sm text-slate-400 font-semibold">${i + 1}</span>
          <div class="order-1 flex-1 min-w-0"><div class="relative" data-ta-host><input data-rf="name" data-ta="item" data-ta-new enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border ${r.name && !L.it ? 'border-amber-400' : 'border-slate-300'} bg-white" placeholder="Item search kariye" value="${esc(r.name)}" aria-label="Item ${i + 1}"></div>
            <div data-hint class="text-[11px] mt-0.5 ${H.cls}">${H.html}</div></div>
          <button type="button" data-rm="${i}" tabindex="-1" class="order-2 sm:order-last w-9 h-10 rounded-lg text-red-600 hover:bg-red-50 text-lg" aria-label="Row ${i + 1} hatao">✕</button>
          <span class="order-3 basis-full h-0 sm:hidden" aria-hidden="true"></span>
          <div class="order-4 w-20 sm:w-24 ml-8 sm:ml-0"><input data-rf="qty" type="number" min="0" step="any" inputmode="decimal" enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border border-slate-300 bg-white" value="${esc(r.qty)}" aria-label="Qty ${i + 1}" placeholder="qty">${L.it && L.it.unit ? `<div class="text-[11px] text-slate-500 mt-0.5">${esc(L.it.unit)}</div>` : ''}</div>
          <div class="order-4 w-24 sm:w-28"><input data-rf="rate" type="number" min="0" step="any" inputmode="decimal" enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border ${rateBad(r, L) ? 'border-red-400' : 'border-slate-300'} bg-white" value="${esc(r.rate)}" aria-label="Rate ${i + 1}" placeholder="rate ${sym()}"></div>
          ${G ? `<span class="order-4 w-12 pt-2.5 text-sm text-slate-600">${L.it ? `${nf(L.pct)}%` : ''}</span>` : ''}
          <span class="order-4 flex-1 sm:flex-none sm:w-28 pt-2.5 text-right font-semibold whitespace-nowrap" data-amt>${L.it && L.qty > 0 ? money(L.total) : ''}</span></div>`;
      }).join('');
      drawSum();
    };
    /* v55: hint / red border / amount of ONE row updated in place — the boxes are never redrawn while typing (cursor stays) */
    function rowHint(r, L) {
      const short = L.it && L.qty > num(L.it.stock);
      return { cls: short ? 'text-red-600 font-semibold' : 'text-slate-500',
        html: L.it ? `${esc(PK.whName ? PK.whName(L.it.warehouse_id) : '')} · stock ${nf(L.it.stock)} ${esc(L.it.unit || '')}${short ? ` — ${nf(r2(L.qty - num(L.it.stock)))} kam (save par add karne ko poochhenge)` : ''}` : r.name ? 'List mein se item chuniye (ya “+ Naya item”)' : '' };
    }
    function rateBad(r, L) { return !!(L.it && !(num(r.rate) > 0) && num(r.qty) > 0); }
    function updateRow(tr) {
      const r = D.rows[Number(tr.dataset.r)]; if (!r) return;
      const L = lineCalc(r), H = rowHint(r, L), h = tr.querySelector('[data-hint]'), rt = tr.querySelector('[data-rf="rate"]'), amt = tr.querySelector('[data-amt]');
      if (h) { h.className = `text-[11px] mt-0.5 ${H.cls}`; h.innerHTML = H.html; }
      if (rt) { rt.classList.toggle('border-red-400', rateBad(r, L)); rt.classList.toggle('border-slate-300', !rateBad(r, L)); }
      if (amt) amt.textContent = L.it && L.qty > 0 ? money(L.total) : '';
    }
    const drawSum = () => {
      let sub = 0, tax = 0, n = 0;
      for (const r of D.rows) { const L = lineCalc(r); if (L.it && L.qty > 0) { sub += L.taxable; tax += L.tax; n++; } }
      const total = r2(sub + tax);
      el.querySelector('[data-total]').textContent = money(total);
      el.querySelector('[data-inr]').textContent = CNY() ? (num(D.fx) > 0 ? `= ${rs(r2(total * num(D.fx)))} (1 ¥ = ₹${nf(num(D.fx))})` : '₹ rate likhiye') : '';
      el.querySelector('[data-sum]').innerHTML = `<div>${nf(n)} item</div>${G && tax > 0 ? `<div>Taxable ${rs(sub)} · GST ${rs(tax)}</div>` : ''}`;
      const left = el.querySelector('[data-part-left]');
      if (left) left.textContent = D.pay === 'part' ? `Baaki udhaar: ${money(Math.max(0, r2(total - num(D.paid))))}` : D.pay === 'full' ? `Mila: ${money(total)} · poora` : '';
      const p = partyOf(D.party), info = el.querySelector('[data-party-info]');
      info.innerHTML = p ? `Udhaar abhi ${rs(p.udhaar_balance)}${p.phone ? ` · ${esc(p.phone)}` : ''}` : D.party.trim() ? '<span class="text-amber-700">Nayi party — bill save par add ho jayegi</span>' : '';
      return total;
    };
    /* v65: mobile + address of the party — filled from the list, saved on the party with the bill */
    const fillParty = (force) => {
      const p = D.partyId ? (PK.state.parties || []).find((x) => String(x.id) === D.partyId) : partyOf(D.party);
      if (!p) { if (force || D.pfill) { D.pphone = ''; D.paddr = ''; D.pfill = ''; } }
      else {
        const auto = force || D.pfill;
        if (auto || !String(D.pphone || '').trim()) D.pphone = p.phone || '';
        if (auto || !String(D.paddr || '').trim()) D.paddr = p.address || '';
        D.pfill = String(p.id);
      }
      const a = F('pphone'), b = F('paddr');
      if (a && document.activeElement !== a) a.value = D.pphone || '';
      if (b && document.activeElement !== b) b.value = D.paddr || '';
    };
    const focusRow = (i, field) => setTimeout(() => { const x = body.querySelector(`[data-r="${i}"] [data-rf="${field}"]`); if (x) { x.focus(); if (x.select) x.select(); } }, 30);
    const addRow = (focus = true) => { D.rows.push({ itemId: '', name: '', qty: '', rate: '' }); saveDraft(); drawRows(); if (focus) focusRow(D.rows.length - 1, 'name'); };
    /** typed item name → the stock item (exact name, else the best match in the list) */
    const resolveItem = (i) => {
      const r = D.rows[i]; if (!r || r.itemId || !String(r.name).trim()) return !!(r && r.itemId);
      const exact = (PK.state.items || []).find((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase());
      const best = exact || (PK.typeahead && PK.typeahead.rank ? ((PK.typeahead.rank('item', r.name) || [])[0] || null) : null);
      const it = best ? itemOf(best.id) : null;
      if (!it) return false;
      setItem(i, it); return true;
    };
    const setItem = (i, it) => {
      const r = D.rows[i]; r.itemId = String(it.id); r.name = it.name;
      if (!(num(r.rate) > 0)) r.rate = defRate(it);
      if (!(num(r.qty) > 0)) r.qty = '1';
      saveDraft(); drawRows();
    };

    /* typing */
    f.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.mf === 'billNo') { delete t.dataset.auto; D.billNo = t.value === autoNo ? '' : t.value; saveDraft(); return; }   // v57: shown automatic no. ≠ custom
      if (t.dataset.mf) { D[t.dataset.mf] = t.value; if (t.dataset.mf === 'pphone' || t.dataset.mf === 'paddr') D.pfill = ''; if (t.dataset.mf === 'party') { D.partyId = ''; fillParty(false); } if (t.dataset.mf === 'fx' && PK.purchase) PK.purchase.saveFx(t.value); saveDraft(); drawSum(); return; }
      const tr = t.closest('[data-r]'); if (!tr || !t.dataset.rf) return;
      const r = D.rows[Number(tr.dataset.r)];
      if (t.dataset.rf === 'name') { if (r.itemId && itemOf(r.itemId) && itemOf(r.itemId).name !== t.value) r.itemId = ''; r.name = t.value; }
      else r[t.dataset.rf] = t.value;
      saveDraft();
      if (t.dataset.rf !== 'name') updateRow(tr);
      drawSum();
    });
    f.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.mf === 'fx') { D.rows.forEach((r) => { const it = itemOf(r.itemId); if (it && !(num(r.rate) > 0)) r.rate = defRate(it); }); saveDraft(); drawRows(); const x = F('fx'); if (x) x.classList.toggle('border-red-400', !(num(D.fx) > 0)); }
      if (t.dataset.mf === 'pay') { el.querySelector('[data-part]').classList.toggle('hidden', t.value === 'udhaar'); el.querySelector('[data-paidbox]').classList.toggle('hidden', t.value !== 'part'); drawSum(); if (t.value === 'part') setTimeout(() => F('paid').focus(), 30); }
      if ((t.dataset.rf === 'qty' || t.dataset.rf === 'rate') && t.closest('[data-r]')) updateRow(t.closest('[data-r]'));
    });
    /* picked from the list */
    /* v57: “+ Naya item: <typed>” from the search list → add-item form with that name → straight into this row */
    f.addEventListener('pk-new', (e) => {
      const tr = e.target.closest('[data-r]'); if (!tr || (e.detail || {}).kind !== 'item' || !PK.itemTools) return;
      const i = Number(tr.dataset.r), r = D.rows[i];
      if (PK.itemTools.ask) { r.name = e.detail.name || r.name; PK.itemTools.ask(r.name, { ctx: 'sale', rate: r.rate, after: (it) => { if (it) { setItem(i, it); focusRow(i, 'qty'); } else drawRows(); } }); return; }   // v58
      PK.itemTools.edit(null, (it) => { if (it) { setItem(i, it); focusRow(i, 'qty'); } else drawRows(); },
        { name: e.detail.name, rate: num(r.rate) > 0 ? r.rate : '', hint: 'Opening stock kitna hai likhiye — bill save hone par stock apne aap kam hoga.' });
    });
    f.addEventListener('pk-pick', (e) => {
      const t = e.target, det = e.detail || {};
      if (det.kind === 'party') { D.party = det.name; D.partyId = String(det.id); fillParty(true); saveDraft(); drawSum(); setTimeout(() => focusRow(0, 'name'), 10); return; }
      const tr = t.closest('[data-r]'); if (!tr || det.kind !== 'item') return;
      const it = itemOf(det.id); if (!it) return;
      const i = Number(tr.dataset.r); setItem(i, it); focusRow(i, 'qty');
    });
    /* Enter = next box (Marg style) */
    f.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      const t = e.target;
      if (t.tagName === 'BUTTON' || t.tagName === 'SELECT') return;
      e.preventDefault();
      if (t.dataset.mf === 'party') return focusRow(0, 'name');
      if (t.dataset.mf === 'billNo') return F('pay').focus();
      if (t.dataset.mf === 'pphone') return F('paddr').focus();
      if (t.dataset.mf === 'paddr') return focusRow(0, 'name');
      if (t.dataset.mf === 'paid' || t.dataset.mf === 'fx') return focusRow(0, 'name');
      const tr = t.closest('[data-r]'); if (!tr) return;
      const i = Number(tr.dataset.r);
      if (t.dataset.rf === 'name') {
        if (!String(D.rows[i].name).trim() && D.rows.some((r) => r.itemId)) { if (D.rows.length > 1 && !D.rows[i].itemId) { D.rows.splice(i, 1); saveDraft(); drawRows(); } return submit(false); }   // empty row + Enter = done
        if (resolveItem(i)) return focusRow(i, 'qty');
        if (PK.itemTools && PK.itemTools.ask) { const r = D.rows[i]; PK.itemTools.ask(r.name, { ctx: 'sale', rate: r.rate, after: (it) => { if (it) { setItem(i, it); focusRow(i, 'qty'); } else drawRows(); } }); return; }   // v58
        return showErr('Item list mein nahi mila — “+ Naya item” se add kariye');
      }
      if (t.dataset.rf === 'qty') return focusRow(i, 'rate');
      if (t.dataset.rf === 'rate') { drawRows(); if (i === D.rows.length - 1) addRow(); else focusRow(i + 1, 'name'); }
    });
    /* shortcuts */
    const onKey = (e) => {
      if (!document.body.contains(f)) { document.removeEventListener('keydown', onKey); return; }
      if (document.querySelector('#modal-root .modal-wrap')) return;
      if (e.key === 'F2' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) { e.preventDefault(); submit(false); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); submit(true); }
    };
    document.addEventListener('keydown', onKey);

    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      D.rows.splice(Number(b.dataset.rm), 1); if (!D.rows.length) D.rows.push({ itemId: '', name: '', qty: '', rate: '' });
      saveDraft(); drawRows();
    });
    if (el._pkOff) el._pkOff.abort();   // v57: one click handler per box — a redraw used to add another (2–3 popups opened at once)
    el._pkOff = new AbortController();
    el.addEventListener('click', async (e) => {
      const cb = e.target.closest('[data-mcur]');
      if (cb) {                                   // v55: ₹ ⇄ ¥ — rates follow the currency
        if (cb.dataset.mcur === (D.cur || 'INR')) return;
        D.cur = cb.dataset.mcur; if (D.cur === 'CNY' && !num(D.fx) && PK.purchase) D.fx = PK.purchase.lastFx();
        D.rows.forEach((r) => { const it = itemOf(r.itemId); if (it) r.rate = defRate(it); });
        saveDraft(); M.mount(el, env);
        if (D.cur === 'CNY' && !num(D.fx)) setTimeout(() => { const x = F('fx'); if (x) x.focus(); }, 30);
        return;
      }
      const b = e.target.closest('[data-mb]'); if (!b) return;
      const a = b.dataset.mb;
      if (a === 'addrow') addRow();
      else if (a === 'clear') {
        if (M.dirty() && !(await PK.confirm({ title: 'Bill saaf karein?', html: 'Is bill mein likha sab hat jayega.', okLabel: 'Haan, saaf karo' }))) return;
        D = { ...blank(), shop: PK.state.clientId }; clearDraft(); M.mount(el, env);
      }
      else if (a === 'saveprint') submit(true);
      else if (a === 'payin') paymentForm(() => { drawSum(); if (env.onSaved) env.onSaved(); });
      else if (a === 'newitem') {
        if (!PK.itemTools) return PK.show('stock');
        const iBlank = D.rows.findIndex((r) => !r.itemId && String(r.name).trim());
        PK.itemTools.edit(null, (made) => {
          const last = made || (PK.state.items || []).slice().sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))[0];
          if (made) { const j = iBlank >= 0 ? iBlank : D.rows.findIndex((r) => !r.itemId && !String(r.name).trim()); if (j >= 0) { setItem(j, made); return; } D.rows.push({ itemId: '', name: '', qty: '', rate: '' }); setItem(D.rows.length - 1, made); return; }
          const i = D.rows.findIndex((r) => !r.itemId);
          if (last && i >= 0 && String(D.rows[i].name).trim().toLowerCase() === last.name.trim().toLowerCase()) setItem(i, last); else drawRows();
        }, { name: iBlank >= 0 ? D.rows[iBlank].name : '' });
      }
      else if (a === 'go-stock') PK.show('stock');
      else if (a === 'go-parties') PK.show('parties');
    }, { signal: el._pkOff.signal });
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });

    let busy = false;
    async function submit(print) {
      if (busy) return;
      showErr('');
      D.rows.forEach((r, i) => resolveItem(i));
      const rows = D.rows.filter((r) => r.itemId || String(r.name).trim() || num(r.qty) > 0);
      const party = String(D.party || '').trim();
      if (!party) { showErr('Party ka naam likhiye'); F('party').focus(); return; }
      const pPhone = String(D.pphone || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''), pAddr = String(D.paddr || '').replace(/\s+/g, ' ').trim().slice(0, 200);   // v65
      if (pPhone && pPhone.length !== 10) { showErr('Mobile number 10 digit ka likhiye (ya khali chhodiye)'); F('pphone').focus(); return; }
      if (!rows.length) { showErr('Kam se kam ek item daaliye'); focusRow(0, 'name'); return; }
      const bad = rows.find((r) => !itemOf(r.itemId));
      if (bad) { showErr(`“${bad.name}” stock mein nahi mila — list se chuniye ya “+ Naya item” dabaiye`); return; }
      const noQty = rows.find((r) => !(num(r.qty) > 0)); if (noQty) { showErr(`${itemOf(noQty.itemId).name} ki qty likhiye`); return; }
      const noRate = rows.find((r) => !(num(r.rate) > 0)); if (noRate) { showErr(`${itemOf(noRate.itemId).name} ka rate likhiye`); return; }
      if (CNY() && !(num(D.fx) > 0)) { showErr('1 ¥ = ₹ kitna — rate likhiye (jaise 12.10)'); F('fx').focus(); return; }
      // the same item on two rows counts together for stock
      const need = new Map();
      for (const r of rows) need.set(r.itemId, r2((need.get(r.itemId) || 0) + num(r.qty)));
      const short = [...need].map(([id, q]) => ({ it: itemOf(id), q })).filter((x) => x.q > num(x.it.stock));
      if (short.length) {
        const ok = await PK.confirm({ title: 'Stock kam hai', okLabel: 'Haan, stock add karke save', danger: false,
          html: `${short.map((x) => `<div><b>${esc(x.it.name)}</b> — stock ${nf(x.it.stock)}, bill mein ${nf(x.q)} · <b>${nf(r2(x.q - num(x.it.stock)))} add</b> honge</div>`).join('')}<p class="text-xs text-slate-500 mt-2">Maal aaya hai to “Haan” dabaiye — utna stock add karke bill save hoga. Nahi to qty kam kariye.</p>` });
        if (!ok) return;
        try { for (const x of short) await PK.db.adjust('items', x.it.id, 'stock', r2(x.q - num(x.it.stock))); await PK.loadClientData(); }
        catch (x) { showErr(`Stock add nahi hua: ${x.message || x}`); return; }
      }
      const total = r2(rows.reduce((s, r) => s + lineCalc(r).total, 0));
      const p = D.partyId ? (PK.state.parties || []).find((x) => String(x.id) === D.partyId) || partyOf(party) : partyOf(party);
      const paid = num(D.paid);
      const payMode = D.pay === 'udhaar' ? 'udhaar' : D.pay === 'part' ? (paid >= total ? 'full' : paid <= 0 ? 'udhaar' : 'due') : 'full';
      const fullNow = payMode === 'full' && !CNY() && total > 0;   // v58: "Poora mila" is saved as a payment with its mode (Cash / UPI …)
      const d = { party: p ? { match: p } : { newName: party }, raw: 'Manual bill', billNo: String(D.billNo || '').trim(), payMode: fullNow ? 'due' : payMode, dueAmt: fullNow ? 0 : payMode === 'due' ? r2(total - paid) : null, payHint: D.mode || 'cash',
        lines: rows.map((r) => ({ item: itemOf(r.itemId), qty: num(r.qty), amount: num(r.rate), kindOverride: 'rate', spoken: r.name })) };
      if (d.billNo) {
        const ex = await PK.sb.from('bills').select('invoice_no').eq('client_id', PK.state.clientId).ilike('invoice_no', d.billNo.replace(/[%_\\]/g, (ch) => `\\${ch}`)).limit(1);
        if (!ex.error && ex.data && ex.data.length) { showErr(`Bill number ${d.billNo} pehle se hai — doosra daaliye ya khali chhodiye`); return; }
      }
      busy = true;
      const sb = el.querySelector('[data-save]'); sb.disabled = true; sb.textContent = 'Save ho raha hai…';
      try {
        const r = CNY() ? await commitFx(d, rows, total, paid) : await PK.sale.commit(d);
        const no = r.invoice_no;
        PK.toast(`✅ Bill ${no} save · ${CNY() ? `${money(r.total_fc)} (${rs(r.total)})` : rs(r.total)}${r.status === 'paid' ? ' · Paid' : r.due !== undefined ? ` · ${rs(r.due)} udhaar` : r.status === 'udhaar' ? ' · Udhaar' : ''}`);
        if (r.renameError) PK.toast(`Bill ${no} number se save hua — ${d.billNo} nahi laga: ${r.renameError}`, 'warn');
        if (pPhone || pAddr) {   // v65: keep the party's mobile / address (new party, or changed now)
          const nm = String(r.party_name || party).trim().toLowerCase();
          const pr = (PK.state.parties || []).find((x) => String(x.name).trim().toLowerCase() === nm);
          const patch = {};
          if (pr && pPhone && pPhone !== String(pr.phone || '').replace(/\D/g, '').slice(-10)) patch.phone = pPhone;
          if (pr && pAddr && pAddr !== String(pr.address || '').trim()) patch.address = pAddr;
          if (pr && Object.keys(patch).length) {
            try { await PK.db.run(PK.sb.from('parties').update(patch).eq('id', pr.id).select('id')); Object.assign(pr, patch); }
            catch (x) { PK.toast(`Bill save hua, par ${r.party_name || party} ka mobile / address save nahi hua`, 'warn'); }
          }
        }
        D = { ...blank(), shop: PK.state.clientId }; clearDraft();
        M.mount(el, env);
        if (env.onSaved) env.onSaved(r);
        if (print && PK.invoice && no) PK.invoice.print(PK.state.clientId, no);
        setTimeout(() => { const x = el.querySelector('[data-mf="party"]'); if (x) x.focus(); }, 60);
      } catch (x) {
        showErr(x.message || String(x)); sb.disabled = false; sb.textContent = 'Save Bill';
      } finally { busy = false; }
    }

    /** v55: ¥ sale — rates in ¥; ₹ value (× rate) goes to udhaar / payments like every bill */
    async function commitFx(d, rows, totalFc, paidFc) {
      const c = PK.client(), fx = num(D.fx);
      const partyName = d.party.match ? d.party.match.name : d.party.newName;
      const v0 = PK.cache ? PK.cache.ver() : null;
      const pay = d.payMode === 'full' ? 'paid' : d.payMode === 'udhaar' ? 'udhaar' : 'pending';
      const { data, error } = await PK.sb.rpc('pk_create_sale_fx', { p_client: String(c.id), p_party_name: partyName, p_payment: pay, p_message: 'Manual bill (¥)',
        p_lines: rows.map((r) => ({ item_id: String(r.itemId), qty: num(r.qty), rate: num(r.rate) })), p_currency: 'CNY', p_fx: fx });
      if (error) throw new Error(/pk_create_sale_fx|schema cache/i.test(error.message) ? '¥ bill ka database update abhi baaki hai (v27) — Pree Khata team se kahiye.' : error.message);
      let writes = 1;
      const want = String(d.billNo || '').trim();
      if (want && want !== String(data.invoice_no)) {
        const { data: rn, error: eR } = await PK.sb.rpc('pk_rename_invoice', { p_client: String(c.id), p_old: data.invoice_no, p_new: want });
        if (eR) data.renameError = eR.message; else { data.invoice_no = rn.invoice_no; writes++; }
      }
      if (pay === 'pending') {                       // "Kuch mila" in ¥ → ₹ payment, the rest becomes udhaar
        const paidInr = Math.min(num(data.total), r2(num(paidFc) * fx));
        const { error: e2 } = await PK.sb.rpc('pk_record_payment', { p_client: String(c.id), p_invoice: data.invoice_no, p_party_name: data.party_name || partyName, p_amount: Math.max(0, paidInr), p_mode: d.payHint || 'cash', p_note: `¥${nf(paidFc)} @ ₹${nf(fx)}` });
        if (e2) throw new Error(`Bill ban gaya (${data.invoice_no}) par payment save nahi hua: ${e2.message}`);
        writes++; data.status = paidInr > 0 ? 'partial' : 'udhaar'; data.due = r2(num(data.total) - paidInr);
      }
      if (PK.cache && PK.cache.refreshRows) await PK.cache.refreshRows(v0, { items: rows.map((r) => r.itemId), parties: [partyName, data.party_name] }, writes); else await PK.loadClientData();
      PK.emit('bill:saved', data);
      return data;
    }

    /* v57: the next bill number is written in the box — tap selects it, type your own to change it */
    let autoNo = '';
    (async () => {
      const bx = F('billNo'); if (!bx || !PK.state.clientId) return;
      bx.addEventListener('focus', () => { if (bx.value) setTimeout(() => { try { bx.select(); } catch (x) { /* */ } }, 0); });
      try { const { data } = await PK.sb.rpc('pk_next_invoice', { p_client: String(PK.state.clientId) }); autoNo = (data && data.invoice_no) || ''; } catch (x) { autoNo = ''; }
      if (autoNo && !String(D.billNo || '').trim() && document.activeElement !== bx && document.body.contains(bx)) { bx.value = autoNo; bx.dataset.auto = '1'; }
    })();

    drawRows();
    if (M._focus) {   // v64: came from Stock → "Becho"
      const j = D.rows.findIndex((r) => String(r.itemId) === M._focus); M._focus = null;
      if (j >= 0) setTimeout(() => { const x = body.querySelector(`[data-r="${j}"] [data-rf="qty"]`); if (x) { x.scrollIntoView({ block: 'center', behavior: 'smooth' }); x.focus(); } }, 120);
    }
  };

  /** 💰 payment received from a party (not against one bill) */
  function paymentForm(done) {
    const m = PK.modal({ title: '💰 Payment mila', body: `
      <form class="space-y-3" autocomplete="off">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Party</span><div class="relative" data-ta-host><input name="party" data-ta="party" required class="${PK.cls.input}" placeholder="Naam likhiye"></div><span data-pinfo class="block text-xs text-slate-500 mt-1"></span></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Amount ₹</span><input name="amt" type="number" min="0" step="any" inputmode="decimal" required class="${PK.cls.input}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Mode</span><select name="mode" class="${PK.cls.input}"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select></label>
          <label class="block col-span-2"><span class="block text-sm font-semibold text-slate-600 mb-1">Date <span class="font-normal text-slate-400">(kis din mila)</span></span><input name="date" type="date" required class="${PK.cls.input}" value="${PK.u.today()}" max="${PK.u.today()}"></label>
        </div>
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Payment save kariye</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    const info = () => { const p = partyOf(f.elements.party.value); m.el.querySelector('[data-pinfo]').textContent = p ? `Udhaar abhi ${rs(p.udhaar_balance)}` : f.elements.party.value.trim() ? 'Party list mein nahi hai' : ''; };
    f.elements.party.addEventListener('input', info); f.addEventListener('pk-pick', () => { info(); f.elements.amt.focus(); });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const p = partyOf(f.elements.party.value), amt = num(f.elements.amt.value);
      if (!p) { err.textContent = 'Party list mein se chuniye'; err.classList.remove('hidden'); return; }
      if (!(amt > 0)) { err.textContent = 'Amount likhiye'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button'); btn.disabled = true;
      const day = f.elements.date.value || PK.u.today();   // v64: payment on an earlier day
      if (day > PK.u.today()) { err.textContent = 'Aage ki date nahi chalegi'; err.classList.remove('hidden'); btn.disabled = false; return; }
      const args = { p_client: String(PK.state.clientId), p_invoice: null, p_party_name: p.name, p_amount: amt, p_mode: f.elements.mode.value, p_note: 'Manual payment' };
      const { data, error } = day === PK.u.today() ? await PK.sb.rpc('pk_record_payment', args) : await PK.sb.rpc('pk_record_payment_on', { ...args, p_date: day });
      if (error) { err.textContent = /pk_record_payment_on|schema cache|could not find/i.test(error.message) ? 'Purani date ka payment abhi nahi ho sakta (database update v28 baaki) — aaj ki date rakhiye' : error.message; err.classList.remove('hidden'); btn.disabled = false; return; }
      await PK.loadClientData(); m.close();
      PK.toast(`✅ ${p.name} se ${rs(amt)} jama${day !== PK.u.today() ? ` (${PK.u.dmy(day)})` : ''} · baaki udhaar ${rs(data && data.party_udhaar)}`);
      if (done) done();
    };
  }
})(window.PK);
