/* =====================================================================
   Pree Khata — purchase.js  (v55)
   Home screen has two tabs, each with its own AI ⇄ Manual switch:
     🧾 Sale      → AI = voice / chat billing (as before) · Manual = manual-bill.js
     🛒 Purchase  → AI = speak / type the purchase, AI fills the form · Manual = the form only
   Purchase bill: supplier, supplier's bill no., date, ₹ or ¥ (with 1 ¥ = ₹ rate), items, GST (₹ only),
   paid / baaki. Saving adds the stock, updates the item's kharid rate (₹) and the supplier's dues.
   Purchase Bills list: Pay · Print · Edit · Delete. Suppliers: dues in ₹ and ¥, pay, add, edit.
   Database: supabase/v27-upgrade.sql (pk_create_purchase · pk_edit_purchase · pk_delete_purchase · pk_pay_supplier)
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const { esc, rs, nf, num, r2 } = PK.u;
  const P = (PK.purchase = {});
  const uid = () => (PK.state.profile && PK.state.profile.id) || 'x';
  const shop = () => String(PK.state.clientId || 'x');
  const LS = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const K = { tab: () => `pk.tab.${uid()}`, mode: () => `pk.pmode.${uid()}`, draft: () => `pk.pdraft.${uid()}.${shop()}`, fx: () => `pk.fx.${shop()}` };

  /* ---------------- money in ₹ or ¥ (shared) ---------------- */
  const yen = (v) => '¥' + (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  PK.money = (v, cur) => (cur === 'CNY' ? yen(v) : rs(v));
  PK.curSym = (cur) => (cur === 'CNY' ? '¥' : '₹');
  const money = PK.money, sym = PK.curSym;
  P.lastFx = () => { const v = num(LS.get(K.fx())); return v > 0 ? v : ''; };
  P.saveFx = (v) => { if (num(v) > 0) LS.set(K.fx(), String(num(v))); };

  /* ---------------- tabs + switches ---------------- */
  P.tab = () => (LS.get(K.tab()) === 'purchase' ? 'purchase' : 'sale');
  P.setTab = (t) => LS.set(K.tab(), t === 'purchase' ? 'purchase' : 'sale');
  P.aiOn = () => LS.get(K.mode()) !== 'manual';
  P.setAi = (on) => LS.set(K.mode(), on ? 'ai' : 'manual');
  /** AI ⇄ Manual pill for a light background. attr = data-mode-toggle (sale) / data-pmode-toggle (purchase) */
  const pill = (manual, attr, what) => `<button type="button" ${attr} role="switch" aria-checked="${manual}"
      aria-label="${what}: ${manual ? 'Manual chalu — AI par jane ke liye dabaiye' : 'AI chalu — Manual par jane ke liye dabaiye'}" title="${manual ? 'Manual (bina AI)' : 'AI (bolo / likho)'} — badalne ke liye dabaiye"
      class="relative h-10 w-[104px] rounded-full border-2 font-bold text-sm flex items-center px-1 select-none ${manual ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-violet-100 border-violet-300 text-violet-900'}">
      <span class="absolute top-[2px] ${manual ? 'left-[2px]' : 'left-[62px]'} w-8 h-8 rounded-full bg-white shadow transition-all"></span>
      <span class="relative flex-1 text-center ${manual ? 'opacity-0' : ''}">AI</span>
      <span class="relative flex-1 text-center ${manual ? '' : 'opacity-0'}">Manual</span></button>`;
  /** Sale | Purchase tabs + the switch of the open tab (drawn under the shop hero) */
  P.barHTML = () => {
    const t = P.tab(), pur = t === 'purchase';
    const saleManual = !!(PK.manual && PK.manual.on());
    const tabBtn = (id, label, on) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${on}" class="h-11 px-4 sm:px-5 rounded-xl font-bold text-sm whitespace-nowrap ${on ? 'bg-wa text-white shadow' : 'text-slate-600 hover:bg-slate-100'}">${label}</button>`;
    return `<div class="flex flex-wrap items-center justify-between gap-3">
      <div role="tablist" aria-label="Sale ya Purchase" class="inline-flex p-1 gap-1 rounded-2xl bg-white border border-slate-200 shadow-sm">
        ${tabBtn('sale', '🧾 Sale / Bikri', !pur)}${tabBtn('purchase', '🛒 Purchase / Kharid', pur)}</div>
      <div class="flex items-center gap-2"><span class="text-xs font-semibold text-slate-500">${pur ? 'Purchase' : 'Sale'} billing</span>
        ${pur ? pill(!P.aiOn(), 'data-pmode-toggle', 'Purchase billing') : pill(saleManual, 'data-mode-toggle', 'Sale billing')}</div>
    </div>`;
  };

  /* ---------------- suppliers ---------------- */
  P.missing = false;
  P.loadSuppliers = async () => {
    const id = PK.state.clientId; if (!id) { PK.state.suppliers = []; return []; }
    const { data, error } = await PK.sb.from('suppliers').select('*').eq('client_id', id).order('name').limit(2000);
    if (error) { P.missing = /suppliers|schema cache|does not exist/i.test(error.message || ''); PK.state.suppliers = PK.state.suppliers || []; if (!P.missing) throw new Error(error.message); return []; }
    P.missing = false; PK.state.suppliers = data || []; return PK.state.suppliers;
  };
  const supplierOf = (name) => (PK.state.suppliers || []).find((s) => s.name.trim().toLowerCase() === String(name || '').trim().toLowerCase()) || null;
  const dueText = (s) => [num(s.due_inr) > 0 ? rs(s.due_inr) : '', num(s.due_cny) > 0 ? yen(s.due_cny) : ''].filter(Boolean).join(' + ');

  /* ---------------- draft (kept on this phone) ---------------- */
  let D = null;
  const blankRow = () => ({ itemId: '', name: '', qty: '', rate: '' });
  const blank = () => ({ supplier: '', billNo: '', date: PK.u.today(), cur: 'INR', fx: P.lastFx(), gst: true, cost: true, pay: 'paid', paid: '', mode: 'cash', note: '', message: '', rows: [blankRow()], editId: null, editRef: '', editPaid: 0 });
  const loadDraft = () => { try { const o = JSON.parse(LS.get(K.draft()) || 'null'); return o && Array.isArray(o.rows) ? o : null; } catch (e) { return null; } };
  const saveDraft = () => { if (D) LS.set(K.draft(), JSON.stringify(D)); };
  const clearDraft = () => LS.del(K.draft());
  P.dirty = () => !!(D && P.tab() === 'purchase' && (D.editId || String(D.supplier).trim() || D.rows.some((r) => r.itemId || String(r.name).trim())));

  const itemOf = (id) => (PK.state.items || []).find((i) => String(i.id) === String(id)) || null;
  const gstShop = () => !!(PK.client() || {}).gst_enabled;
  const gstOn = () => gstShop() && D.cur === 'INR' && D.gst !== false;
  const fxOf = () => (D.cur === 'CNY' ? num(D.fx) : 1);
  const lineCalc = (r) => {
    const it = itemOf(r.itemId), qty = num(r.qty), rate = num(r.rate), taxable = r2(qty * rate);
    const pct = gstOn() && it ? num(it.gst_percent) : 0, tax = r2((taxable * pct) / 100);
    return { it, qty, rate, taxable, pct, tax, total: r2(taxable + tax) };
  };
  /** default purchase rate of an item in the bill currency */
  const defRate = (it) => {
    const pr = num(it && it.purchase_rate);
    if (!(pr > 0)) return '';
    if (D.cur === 'CNY') { const fx = num(D.fx); return fx > 0 ? String(r2(pr / fx)) : ''; }
    return String(r2(pr));
  };

  /* ---------------- the Purchase tab ---------------- */
  let host = null, envRef = {}, list = [], filter = '30', search = '';
  let stopRecNow = null;
  if (PK.on) PK.on('view:changed', () => { if (stopRecNow) { try { stopRecNow(); } catch (e) { /* ignore */ } stopRecNow = null; } });
  P.mount = async (el, env = {}) => {
    host = el; envRef = env;
    D = D && D.shop === shop() ? D : { ...blank(), ...(loadDraft() || {}), shop: shop() };
    if (!D.fx) D.fx = P.lastFx();
    const AI = P.aiOn();
    el.innerHTML = `
      <div data-pkpi class="grid grid-cols-1 sm:grid-cols-3 gap-4"></div>
      ${AI ? `<section data-pai class="${PK.cls.card} p-4 sm:p-5"></section>` : ''}
      <section data-pform class="${PK.cls.card} p-4 sm:p-5"></section>
      <section class="${PK.cls.card} p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 class="font-head text-lg font-bold">Purchase Bills</h2>
          <div class="flex gap-2 flex-wrap">
            <button type="button" data-pg="suppliers" class="${PK.cls.btnSm} bg-white border border-slate-300 h-10">🏭 Suppliers</button>
            <button type="button" data-pg="paysup" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 border border-emerald-200 h-10">💸 Supplier ko diya</button>
            <input data-psearch autocomplete="off" class="${PK.cls.input} !h-10 max-w-[180px]" placeholder="Supplier / item / no." value="${esc(search)}">
            <select data-pfilter class="h-10 border border-slate-300 rounded-xl px-2 bg-white"><option value="0">Aaj / Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">1 saal</option></select>
          </div>
        </div>
        <div data-plist class="overflow-x-auto text-sm text-slate-400">Loading…</div>
      </section>`;
    el.querySelector('[data-pfilter]').value = filter;
    el.querySelector('[data-pfilter]').onchange = (e) => { filter = e.target.value; loadList(); };
    el.querySelector('[data-psearch]').oninput = PK.u.debounce((e) => { search = e.target.value; drawList(); }, 200);
    el.querySelector('[data-pg="suppliers"]').onclick = () => suppliersModal();
    el.querySelector('[data-pg="paysup"]').onclick = () => payForm(null, null);
    drawKpis();
    if (AI) drawAI(el.querySelector('[data-pai]'));
    drawForm();
    try { await P.loadSuppliers(); } catch (e) { PK.toast(e.message, 'error'); }
    drawKpis();
    if (P.missing) { el.querySelector('[data-plist]').innerHTML = `<div class="py-8 text-center text-amber-800 font-semibold">Purchase ka database update abhi baaki hai (v27) — Pree Khata team se kahiye.</div>`; return; }
    drawForm();
    await loadList();
  };
  const refresh = async () => { try { await Promise.all([PK.loadClientData(), P.loadSuppliers()]); } catch (e) { /* offline → next open */ } drawKpis(); await loadList(); };

  function drawKpis() {
    const box = host && host.querySelector('[data-pkpi]'); if (!box) return;
    const sups = PK.state.suppliers || [];
    const dueInr = r2(sups.reduce((s, x) => s + num(x.due_inr), 0)), dueCny = r2(sups.reduce((s, x) => s + num(x.due_cny), 0));
    const today = list.filter((p) => PK.u.dayKey(p.purchase_date) === PK.u.today());
    const todayInr = r2(today.reduce((s, p) => s + num(p.total_inr), 0));
    const card = (bg, label, value, sub, act) => `<button type="button" ${act ? `data-pk="${act}"` : ''} class="text-left rounded-2xl p-5 ${bg} border border-white hover:shadow-md transition">
        <div class="text-sm font-semibold text-slate-600">${label}</div>
        <div class="font-head font-extrabold mt-3 leading-none whitespace-nowrap" style="font-size:clamp(22px,3vw,30px)">${value}</div>
        <div class="text-xs text-slate-500 mt-2 truncate">${sub}</div></button>`;
    box.innerHTML = card('bg-violet-50', "Aaj ki Kharid / Today's Purchase", rs(todayInr), `${nf(today.length)} purchase bill aaj`, '') +
      card('bg-red-50', 'Supplier ko dena / Payable', dueInr > 0 || !(dueCny > 0) ? rs(dueInr) : yen(dueCny), dueCny > 0 && dueInr > 0 ? `+ ${yen(dueCny)} · ${nf(sups.filter((s) => num(s.due_inr) > 0 || num(s.due_cny) > 0).length)} supplier` : `${nf(sups.filter((s) => num(s.due_inr) > 0 || num(s.due_cny) > 0).length)} supplier ko dena hai`, 'suppliers') +
      card('bg-emerald-50', 'Suppliers', nf(sups.length), 'List, dues, payment', 'suppliers');
    box.querySelectorAll('[data-pk="suppliers"]').forEach((b) => (b.onclick = () => suppliersModal()));
  }

  /* ---------------- AI box: speak / type → AI fills the form ---------------- */
  function drawAI(box) {
    if (!box) return;
    box.innerHTML = `
      <div class="flex items-center gap-3 mb-3">
        <div class="w-10 h-10 rounded-xl bg-violet-50 text-violet-700 grid place-items-center text-lg" aria-hidden="true">🤖</div>
        <div class="flex-1"><h2 class="font-head text-lg font-bold leading-tight">AI Kharid — bolo ya likho</h2>
          <div class="text-xs text-slate-500">AI neeche ka form bhar dega · check karke Save dabaiye</div></div>
      </div>
      <div class="flex items-end gap-2">
        <textarea data-ait rows="2" autocomplete="off" class="flex-1 min-h-[52px] max-h-40 py-3 px-4 rounded-2xl border border-slate-300 text-base leading-6 bg-white resize-none focus:outline-none focus:ring-2 focus:ring-violet-300 focus:border-violet-400"
          placeholder="Jaise: Guangzhou Trading se 500 piece bottle 3.5 yuan, rate 12.10, abhi payment baaki">${esc(D.message || '')}</textarea>
        <button type="button" data-aimic aria-label="Bolkar likho" class="w-12 h-12 rounded-full grid place-items-center flex-none bg-white border border-slate-300 text-slate-700 hover:bg-slate-50">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
        <button type="button" data-aigo aria-label="AI se form bharo" class="h-12 px-4 rounded-full bg-violet-600 text-white font-bold flex-none hover:bg-violet-700">Bharo ➤</button>
      </div>
      <div data-airec class="hidden mt-2"></div>
      <div class="flex gap-2 overflow-x-auto mt-2 pb-1">${['Sharma Traders se 20 carton bottle 450 ka liya, payment baaki', 'Guangzhou se 1000 piece cap 0.8 yuan rate 12.1', 'Gupta ji se 10 bori cement 360, 2000 de diye'].map((t) => `<button type="button" data-aiex class="text-xs font-semibold rounded-full px-3 py-1.5 border border-violet-200 bg-violet-50 text-violet-800 whitespace-nowrap hover:bg-violet-100">${esc(t)}</button>`).join('')}</div>
      <p data-aimsg class="text-sm mt-2 hidden" role="status" aria-live="polite"></p>`;
    const ta = box.querySelector('[data-ait]'), msg = box.querySelector('[data-aimsg]'), go = box.querySelector('[data-aigo]');
    const say = (t, tone = 'info') => { msg.textContent = t || ''; msg.className = `text-sm mt-2 ${t ? '' : 'hidden'} ${tone === 'error' ? 'text-red-700 font-semibold' : tone === 'ok' ? 'text-emerald-700 font-semibold' : 'text-slate-600'}`; };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); run(); } });
    box.querySelectorAll('[data-aiex]').forEach((b) => (b.onclick = () => { ta.value = b.textContent; ta.focus(); }));
    go.onclick = () => run();
    let busy = false;
    async function run(textIn) {
      const text = String(textIn ?? ta.value).trim();
      if (!text) { say('Pehle boliye ya likhiye — supplier, maal, qty, rate', 'error'); ta.focus(); return; }
      if (busy) return; busy = true; go.disabled = true; go.textContent = 'Samajh raha…'; say('');
      try {
        const r = await Promise.race([PK.api('ai-chat', { message: text, client_id: shop(), history: [], purpose: 'purchase' }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('AI ne time par jawab nahi diya — dobara try kariye ya form khud bhariye')), 25000))]);
        const calls = Array.isArray(r.calls) ? r.calls : [];
        const call = calls.find((x) => x.name === 'create_purchase');
        if (!call) { const rep = calls.find((x) => x.name === 'reply'); say(rep && rep.args && rep.args.text ? rep.args.text : 'Samajh nahi aaya — supplier, maal, qty aur rate boliye.', 'error'); return; }
        const n = fillFromAI(call.args || {}, text);
        ta.value = '';
        drawForm();
        say(`✅ AI ne form bhar diya — ${n.ok} item mile${n.miss ? `, ${n.miss} item list mein nahi (peele box — list se chuniye ya “+ Naya item”)` : ''}. Check karke Save dabaiye.`, n.miss ? 'info' : 'ok');
        const f = host.querySelector('[data-pform]'); if (f && f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e) {
        const off = ['WALLET_EMPTY', 'NO_AI', 'AI_OFF_CLIENT', 'AI_KEY'].includes(e.code) || e.status === 501 || e.status === 402;
        say(off ? `${e.message} — neeche ka form khud bhar sakte hain (Manual).` : e.message, 'error');
      } finally { busy = false; go.disabled = false; go.textContent = 'Bharo ➤'; }
    }
    /* mic: ● timer · 🗑 · ■ (text box mein) · ➤ (seedha bharo) */
    const micBtn = box.querySelector('[data-aimic]'), recBox = box.querySelector('[data-airec]');
    let rec = null, chunks = [], stream = null, t0 = 0, tick = null, sendAfter = false, cancelled = false;
    const stopAll = () => { clearInterval(tick); tick = null; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; recBox.classList.add('hidden'); recBox.innerHTML = ''; micBtn.disabled = false; };
    const drawRec = () => {
      const s = Math.floor((Date.now() - t0) / 1000);
      recBox.classList.remove('hidden');
      recBox.innerHTML = `<div class="flex items-center gap-2 rounded-2xl bg-red-50 border border-red-200 p-2">
        <span class="w-3 h-3 rounded-full bg-red-600 animate-pulse" aria-hidden="true"></span><b class="font-mono text-red-700 min-w-[44px]">${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</b>
        <span class="flex-1 text-sm text-slate-600">Bol rahe hain…</span>
        <button type="button" data-rc="trash" class="w-10 h-10 rounded-full bg-white border border-slate-300" aria-label="Recording delete karo">🗑</button>
        <button type="button" data-rc="stop" class="h-10 px-3 rounded-full bg-white border border-slate-300 font-semibold text-sm" aria-label="Rok kar text likho">■ Likho</button>
        <button type="button" data-rc="send" class="w-10 h-10 rounded-full bg-violet-600 text-white font-bold" aria-label="Rok kar seedha form bharo">➤</button></div>`;
    };
    recBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rc]'); if (!b || !rec) return;
      cancelled = b.dataset.rc === 'trash'; sendAfter = b.dataset.rc === 'send';
      try { rec.stop(); } catch (x) { stopAll(); }
    });
    micBtn.onclick = async () => {
      if (rec) return;
      if (!navigator.mediaDevices || !window.MediaRecorder) return say('Is browser mein mic recording nahi hai — likhkar bhejiye', 'error');
      if (!envRef.transcribe) return say('Voice abhi tayyar nahi — page dobara kholiye', 'error');
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e) { return say('Mic ki permission nahi mili — browser settings mein mic allow kariye', 'error'); }
      chunks = []; cancelled = false; sendAfter = false;
      try { rec = new MediaRecorder(stream); } catch (e) { stopAll(); return say('Mic shuru nahi hua', 'error'); }
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
      rec.onstop = async () => {
        const took = Date.now() - t0, blob = new Blob(chunks, { type: (rec && rec.mimeType) || 'audio/webm' });
        rec = null; stopAll();
        if (cancelled) { say('🗑 Recording delete kar di'); return; }
        if (took < 600 || !blob.size) { say('Recording bahut chhoti thi — dobara boliye', 'error'); return; }
        say('Sun raha hoon…');
        try {
          const r = await envRef.transcribe(blob, took);
          const t = String((r && r.text) || '').trim();
          if (!t) { say('Aawaz samajh nahi aayi — dobara boliye', 'error'); return; }
          ta.value = (ta.value.trim() ? `${ta.value.trim()} ` : '') + t;
          if (sendAfter) run(); else { say('Text check karke “Bharo ➤” dabaiye'); ta.focus(); }
        } catch (e) { say(e.message || 'Voice nahi chali', 'error'); }
      };
      t0 = Date.now(); rec.start(250); micBtn.disabled = true; drawRec(); tick = setInterval(drawRec, 500);
      setTimeout(() => { if (rec && Date.now() - t0 > 119000) { sendAfter = false; try { rec.stop(); } catch (x) { /* ignore */ } } }, 120000);
    };
    stopRecNow = () => { if (rec) { cancelled = true; try { rec.stop(); } catch (e) { /* ignore */ } } stopAll(); };   // (PK.onLeave keeps one handler — the chat's — so not used here)
  }
  /** AI result → the draft. Returns { ok, miss } item counts. */
  function fillFromAI(a, text) {
    const base = D.editId ? D : { ...blank(), shop: shop(), fx: D.fx || P.lastFx() };
    const d = { ...base };
    if (a.supplier_name) {
      const ex = supplierOf(a.supplier_name);
      const best = ex || ((PK.typeahead && PK.typeahead.rank('supplier', a.supplier_name)) || []).find((x) => x.r <= 1);
      d.supplier = ex ? ex.name : best ? best.name : a.supplier_name;
    }
    if (a.supplier_bill_no) d.billNo = a.supplier_bill_no;
    d.cur = a.currency === 'CNY' ? 'CNY' : /\b(yuan|yuwan|rmb|cny)\b|¥|युआन/i.test(text) ? 'CNY' : 'INR';
    if (d.cur === 'CNY' && num(a.fx_rate) > 0) d.fx = String(num(a.fx_rate));
    const rows = []; let ok = 0, miss = 0;
    for (const l of a.items || []) {
      const name = String(l.item_name || '').trim(); if (!name) continue;
      const exact = (PK.state.items || []).find((i) => i.name.trim().toLowerCase() === name.toLowerCase());
      const best = exact || (((PK.typeahead && PK.typeahead.rank('item', name)) || []).find((x) => x.r <= 2) || null);
      const it = best ? itemOf(best.id) : null;
      const qty = num(l.qty) > 0 ? num(l.qty) : 1;
      let rate = num(l.rate) > 0 ? num(l.rate) : num(l.line_total) > 0 ? r2(num(l.line_total) / qty) : 0;
      D = d; if (!(rate > 0) && it) rate = num(defRate(it));
      rows.push({ itemId: it ? String(it.id) : '', name: it ? it.name : name, qty: String(qty), rate: rate > 0 ? String(rate) : '' });
      if (it) ok++; else miss++;
    }
    d.rows = rows.length ? rows : [blankRow()];
    if (!d.editId) {
      if (a.payment_mode === 'paid') d.pay = 'paid';
      else if (a.payment_mode === 'unpaid') d.pay = 'unpaid';
      else if (a.payment_mode === 'partial') { d.pay = 'part'; d.paid = num(a.amount_paid) > 0 ? String(num(a.amount_paid)) : ''; }
    }
    d.message = text.slice(0, 480);
    D = d; saveDraft();
    return { ok, miss };
  }

  /* ---------------- the purchase form (Manual, and what AI fills) ---------------- */
  function drawForm() {
    const el = host && host.querySelector('[data-pform]'); if (!el) return;
    const EDIT = !!D.editId, G = gstShop() && D.cur === 'INR';
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl ${EDIT ? 'bg-amber-100 text-amber-800' : 'bg-blue-50 text-wa'} grid place-items-center text-lg" aria-hidden="true">${EDIT ? '✏️' : '🛒'}</div>
          <div><h2 class="font-head text-lg font-bold leading-tight">${EDIT ? `Edit purchase ${esc(D.editRef)}` : 'Purchase Bill / Kharid'}</h2>
            <div class="text-xs text-slate-500">Save karte hi stock badhega · Enter = agla box · Ctrl+S / F2 = Save</div></div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${EDIT ? `<button type="button" data-pb="canceledit" class="${PK.cls.btnSm} bg-amber-50 border border-amber-300 text-amber-900">✕ Edit chhodo</button>` : ''}
          <button type="button" data-pb="newitem" class="${PK.cls.btnSm} bg-white border border-slate-300">+ Naya item</button>
          <button type="button" data-pb="go-stock" class="${PK.cls.btnSm} bg-white border border-slate-300">📦 Stock</button>
        </div>
      </div>
      <form data-pf class="space-y-3" autocomplete="off">
        <div class="grid sm:grid-cols-12 gap-3">
          <label class="block sm:col-span-5"><span class="block text-sm font-semibold text-slate-600 mb-1">Supplier / Kisse liya</span>
            <div class="relative" data-ta-host><input data-f="supplier" data-ta="supplier" enterkeyhint="next" class="${PK.cls.input}" placeholder="Naam likhiye — list aayegi (naya bhi chalega)" value="${esc(D.supplier)}"></div>
            <span data-sinfo class="block text-xs mt-1 text-slate-500"></span></label>
          <label class="block sm:col-span-4"><span class="block text-sm font-semibold text-slate-600 mb-1">Supplier bill no. <span class="font-normal text-slate-400">(optional)</span></span>
            <input data-f="billNo" maxlength="40" class="${PK.cls.input} font-mono" value="${esc(D.billNo)}" placeholder="jaise GZ-1088"></label>
          <label class="block sm:col-span-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Date</span>
            <input data-f="date" type="date" class="${PK.cls.input}" value="${esc(D.date || PK.u.today())}"></label>
        </div>
        <div class="flex flex-wrap items-end gap-3">
          <div><span class="block text-sm font-semibold text-slate-600 mb-1">Currency</span>
            <div class="inline-flex p-1 gap-1 rounded-xl bg-slate-100" role="radiogroup" aria-label="Currency">
              ${[['INR', '₹ Rupaye'], ['CNY', '¥ Yuan (RMB)']].map(([v, l]) => `<button type="button" role="radio" aria-checked="${D.cur === v}" data-cur="${v}" class="h-10 px-3 rounded-lg text-sm font-bold ${D.cur === v ? 'bg-white shadow text-ink' : 'text-slate-500'}">${l}</button>`).join('')}</div></div>
          ${D.cur === 'CNY' ? `<label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">1 ¥ = ₹</span>
            <input data-f="fx" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input} !w-32 ${num(D.fx) > 0 ? '' : 'border-red-400 ring-2 ring-red-100'}" value="${esc(D.fx)}" placeholder="12.10"></label>
            <span class="text-xs text-slate-500 pb-3">Rate ¥ mein likhiye · stock ka kharid rate ₹ mein save hoga · ¥ bill par GST nahi</span>` : ''}
          ${G ? `<label class="flex items-center gap-2 h-12 text-sm font-semibold text-slate-700"><input data-f="gst" type="checkbox" class="w-5 h-5" ${D.gst !== false ? 'checked' : ''}> GST lagao (input credit)</label>` : ''}
        </div>
        <div>
          <div class="hidden sm:flex items-end gap-2 pb-1 border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-500">
            <span class="w-6">#</span><span class="flex-1">Item</span><span class="w-24">Qty</span><span class="w-28">Rate ${sym(D.cur)}</span>${gstOn() ? '<span class="w-12">GST</span>' : ''}<span class="w-28 text-right">Amount</span><span class="w-9"></span></div>
          <div data-prows></div>
        </div>
        <button type="button" data-pb="addrow" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark border border-blue-200">+ Aur item (Enter)</button>
        <label class="flex items-center gap-2 text-sm text-slate-600"><input data-f="cost" type="checkbox" class="w-4 h-4" ${D.cost !== false ? 'checked' : ''}> Items ka kharid rate (₹) is bill se update karo</label>
        ${EDIT ? `<p class="text-sm text-slate-600 bg-slate-50 rounded-xl p-2">Payment: ${D.editPaid > 0 ? `<b>${money(D.editPaid, D.cur)}</b> diye ja chuke hain — total isse kam nahi ho sakta.` : 'abhi kuch nahi diya.'} Aur payment list mein “Pay” se.</p>` : `
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">Payment</span>
            <select data-f="pay" class="${PK.cls.input}"><option value="paid">Poora diya</option><option value="unpaid">Sab baaki (udhaar)</option><option value="part">Kuch diya</option></select></label>
          <label class="block ${D.pay === 'part' ? '' : 'hidden'}" data-partbox><span class="block text-sm font-semibold text-slate-600 mb-1">Kitna diya ${sym(D.cur)}</span><input data-f="paid" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}" value="${esc(D.paid)}"></label>
          <label class="block ${D.pay === 'unpaid' ? 'hidden' : ''}" data-modebox><span class="block text-sm font-semibold text-slate-600 mb-1">Mode</span><select data-f="mode" class="${PK.cls.input}"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select></label>
          <div class="self-end text-sm text-slate-600 pb-3" data-left></div>
        </div>`}
        <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Note (optional)</span><input data-f="note" maxlength="300" class="${PK.cls.input} !h-10" value="${esc(D.note)}" placeholder="jaise container no., transport"></label>
        <div class="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-3">
          <div class="text-sm text-slate-600 space-y-0.5" data-psum></div>
          <div class="text-right"><div class="text-xs text-slate-500">Kul / Total</div><div class="font-head text-3xl font-extrabold" data-ptotal>${money(0, D.cur)}</div><div class="text-xs text-slate-500" data-pinr></div></div>
        </div>
        <p data-perr class="text-sm text-red-700 font-semibold hidden" role="alert"></p>
        <div class="flex flex-wrap gap-2">
          <button type="submit" data-psave class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark flex-1 min-w-[140px]">${EDIT ? 'Changes save karo' : 'Save Purchase'}</button>
          <button type="button" data-pb="saveprint" class="${PK.cls.btn} bg-ink text-white hover:bg-slate-700">Save + Print</button>
          <button type="button" data-pb="clear" class="${PK.cls.btn} bg-white border border-slate-300 text-slate-700">Clear</button>
        </div>
      </form>`;
    const f = el.querySelector('[data-pf]'), body = el.querySelector('[data-prows]'), err = el.querySelector('[data-perr]');
    const F = (k) => f.querySelector(`[data-f="${k}"]`);
    if (F('pay')) F('pay').value = D.pay;
    if (F('mode')) F('mode').value = D.mode || 'cash';
    const showErr = (t) => { err.textContent = t || ''; err.classList.toggle('hidden', !t); };

    const drawRows = () => {
      const GS = gstOn();
      body.innerHTML = D.rows.map((r, i) => {
        const L = lineCalc(r);
        return `<div class="flex flex-wrap sm:flex-nowrap items-start gap-x-2 gap-y-1.5 py-2 border-b border-slate-100" data-r="${i}">
          <span class="order-1 w-6 pt-2.5 text-sm text-slate-400 font-semibold">${i + 1}</span>
          <div class="order-1 flex-1 min-w-0"><div class="relative" data-ta-host><input data-rf="name" data-ta="item" enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border ${r.name && !L.it ? 'border-amber-400 bg-amber-50' : 'border-slate-300 bg-white'}" placeholder="Item search kariye" value="${esc(r.name)}" aria-label="Item ${i + 1}"></div>
            <div data-hint class="text-[11px] mt-0.5 ${rowHint(r, L).cls}">${rowHint(r, L).html}</div></div>
          <button type="button" data-rm="${i}" tabindex="-1" class="order-2 sm:order-last w-9 h-10 rounded-lg text-red-600 hover:bg-red-50 text-lg" aria-label="Row ${i + 1} hatao">✕</button>
          <span class="order-3 basis-full h-0 sm:hidden" aria-hidden="true"></span>
          <div class="order-4 w-20 sm:w-24 ml-8 sm:ml-0"><input data-rf="qty" type="number" min="0" step="any" inputmode="decimal" enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border border-slate-300 bg-white" value="${esc(r.qty)}" aria-label="Qty ${i + 1}" placeholder="qty">${L.it && L.it.unit ? `<div class="text-[11px] text-slate-500 mt-0.5">${esc(L.it.unit)}</div>` : ''}</div>
          <div class="order-4 w-24 sm:w-28"><input data-rf="rate" type="number" min="0" step="any" inputmode="decimal" enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border ${rateBad(r, L) ? 'border-red-400' : 'border-slate-300'} bg-white" value="${esc(r.rate)}" aria-label="Rate ${i + 1}" placeholder="rate ${sym(D.cur)}"></div>
          ${GS ? `<span class="order-4 w-12 pt-2.5 text-sm text-slate-600">${L.it ? `${nf(L.pct)}%` : ''}</span>` : ''}
          <span class="order-4 flex-1 sm:flex-none sm:w-28 pt-2.5 text-right font-semibold whitespace-nowrap" data-amt>${L.it && L.qty > 0 ? money(L.total, D.cur) : ''}</span></div>`;
      }).join('');
      drawSum();
    };
    function rowHint(r, L) {
      return { cls: r.name && !L.it ? 'text-amber-700 font-semibold' : 'text-slate-500',
        html: L.it ? `${esc(PK.whName ? PK.whName(L.it.warehouse_id) : '')} · stock ${nf(L.it.stock)} ${esc(L.it.unit || '')} → <b>${nf(r2(num(L.it.stock) + L.qty))}</b>${num(L.it.purchase_rate) > 0 ? ` · pichhla kharid ${rs(L.it.purchase_rate)}` : ''}` : r.name ? 'List mein se item chuniye (ya “+ Naya item”)' : '' };
    }
    function rateBad(r, L) { return !!(L.it && !(num(r.rate) > 0) && num(r.qty) > 0); }
    function updateRow(tr) {   // in place — boxes never redrawn while typing (cursor stays where it was tapped)
      const r = D.rows[Number(tr.dataset.r)]; if (!r) return;
      const L = lineCalc(r), H = rowHint(r, L), h = tr.querySelector('[data-hint]'), rt = tr.querySelector('[data-rf="rate"]'), amt = tr.querySelector('[data-amt]');
      if (h) { h.className = `text-[11px] mt-0.5 ${H.cls}`; h.innerHTML = H.html; }
      if (rt) { rt.classList.toggle('border-red-400', rateBad(r, L)); rt.classList.toggle('border-slate-300', !rateBad(r, L)); }
      if (amt) amt.textContent = L.it && L.qty > 0 ? money(L.total, D.cur) : '';
    }
    const drawSum = () => {
      let sub = 0, tax = 0, n = 0;
      for (const r of D.rows) { const L = lineCalc(r); if (L.it && L.qty > 0) { sub += L.taxable; tax += L.tax; n++; } }
      const total = r2(sub + tax), fx = fxOf();
      el.querySelector('[data-ptotal]').textContent = money(total, D.cur);
      el.querySelector('[data-pinr]').textContent = D.cur === 'CNY' ? (fx > 0 ? `= ${rs(r2(total * fx))} (1 ¥ = ₹${nf(fx)})` : '₹ rate likhiye') : '';
      el.querySelector('[data-psum]').innerHTML = `<div>${nf(n)} item</div>${tax > 0 ? `<div>Taxable ${money(sub, D.cur)} · GST ${money(tax, D.cur)}</div>` : ''}`;
      const left = el.querySelector('[data-left]');
      if (left) left.textContent = D.pay === 'part' ? `Baaki dena: ${money(Math.max(0, r2(total - num(D.paid))), D.cur)}` : D.pay === 'unpaid' ? `Poora ${money(total, D.cur)} baaki` : '';
      const s = supplierOf(D.supplier), info = el.querySelector('[data-sinfo]');
      info.innerHTML = s ? `${dueText(s) ? `Pehle se dena: <b>${esc(dueText(s))}</b>` : 'Koi baaki nahi'}${s.phone ? ` · ${esc(s.phone)}` : ''}` : String(D.supplier).trim() ? '<span class="text-amber-700">Naya supplier — save par add ho jayega</span>' : '';
      return total;
    };
    const focusRow = (i, field) => setTimeout(() => { const x = body.querySelector(`[data-r="${i}"] [data-rf="${field}"]`); if (x) { x.focus(); if (x.select) x.select(); } }, 30);
    const addRow = (focus = true) => { D.rows.push(blankRow()); saveDraft(); drawRows(); if (focus) focusRow(D.rows.length - 1, 'name'); };
    const setItem = (i, it) => {
      const r = D.rows[i]; r.itemId = String(it.id); r.name = it.name;
      if (!(num(r.rate) > 0)) r.rate = defRate(it);
      if (!(num(r.qty) > 0)) r.qty = '1';
      saveDraft(); drawRows();
    };
    const resolveItem = (i) => {
      const r = D.rows[i]; if (!r || r.itemId || !String(r.name).trim()) return !!(r && r.itemId);
      const exact = (PK.state.items || []).find((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase());
      if (!exact) return false;
      setItem(i, exact); return true;
    };

    f.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.f && t.type !== 'checkbox') { D[t.dataset.f] = t.value; saveDraft(); if (t.dataset.f === 'fx') P.saveFx(t.value); drawSum(); return; }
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
      if (t.type === 'checkbox' && t.dataset.f) { D[t.dataset.f] = t.checked; saveDraft(); if (t.dataset.f === 'gst') drawForm(); return; }
      if (t.dataset.f === 'pay') { saveDraft(); el.querySelector('[data-partbox]').classList.toggle('hidden', t.value !== 'part'); el.querySelector('[data-modebox]').classList.toggle('hidden', t.value === 'unpaid'); drawSum(); if (t.value === 'part') setTimeout(() => F('paid').focus(), 30); }
      if (t.dataset.f === 'fx') { D.rows.forEach((r) => { const it = itemOf(r.itemId); if (it && !(num(r.rate) > 0)) r.rate = defRate(it); }); saveDraft(); drawForm(); }
      if ((t.dataset.rf === 'qty' || t.dataset.rf === 'rate') && t.closest('[data-r]')) updateRow(t.closest('[data-r]'));
    });
    f.addEventListener('pk-pick', (e) => {
      const t = e.target, det = e.detail || {};
      if (det.kind === 'supplier') { D.supplier = det.name; saveDraft(); drawSum(); setTimeout(() => { const x = F('billNo'); if (x) x.focus(); }, 10); return; }
      const tr = t.closest('[data-r]'); if (!tr || det.kind !== 'item') return;
      const it = itemOf(det.id); if (!it) return;
      const i = Number(tr.dataset.r); setItem(i, it); focusRow(i, 'qty');
    });
    f.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      const t = e.target;
      if (t.tagName === 'BUTTON' || t.tagName === 'SELECT' || t.type === 'checkbox') return;
      e.preventDefault();
      if (t.dataset.f === 'supplier') return F('billNo').focus();
      if (t.dataset.f === 'billNo' || t.dataset.f === 'date' || t.dataset.f === 'fx' || t.dataset.f === 'paid' || t.dataset.f === 'note') return focusRow(0, 'name');
      const tr = t.closest('[data-r]'); if (!tr) return;
      const i = Number(tr.dataset.r);
      if (t.dataset.rf === 'name') {
        if (!String(D.rows[i].name).trim() && D.rows.some((r) => r.itemId)) { if (D.rows.length > 1 && !D.rows[i].itemId) { D.rows.splice(i, 1); saveDraft(); drawRows(); } return submit(false); }
        if (resolveItem(i)) return focusRow(i, 'qty');
        return showErr('Item list mein nahi mila — list se chuniye ya “+ Naya item” se add kariye');
      }
      if (t.dataset.rf === 'qty') return focusRow(i, 'rate');
      if (t.dataset.rf === 'rate') { drawRows(); if (i === D.rows.length - 1) addRow(); else focusRow(i + 1, 'name'); }
    });
    const onKey = (e) => {
      if (!document.body.contains(f)) { document.removeEventListener('keydown', onKey); return; }
      if (document.querySelector('#modal-root .modal-wrap')) return;
      if (e.key === 'F2' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) { e.preventDefault(); submit(false); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); submit(true); }
    };
    document.addEventListener('keydown', onKey);
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      D.rows.splice(Number(b.dataset.rm), 1); if (!D.rows.length) D.rows.push(blankRow());
      saveDraft(); drawRows();
    });
    el.addEventListener('click', async (e) => {
      const cb = e.target.closest('[data-cur]');
      if (cb) {
        const to = cb.dataset.cur; if (to === D.cur) return;
        if (D.editId && D.editPaid > 0) { PK.toast('Is bill par payment ho chuka hai — currency nahi badal sakte', 'warn'); return; }
        D.cur = to; if (to === 'CNY' && !num(D.fx)) D.fx = P.lastFx();
        D.rows.forEach((r) => { const it = itemOf(r.itemId); if (it) r.rate = defRate(it); });   // rates follow the currency
        saveDraft(); drawForm();
        if (to === 'CNY' && !num(D.fx)) setTimeout(() => { const x = F('fx'); if (x) x.focus(); }, 30);
        return;
      }
      const b = e.target.closest('[data-pb]'); if (!b) return;
      const a = b.dataset.pb;
      if (a === 'addrow') addRow();
      else if (a === 'clear' || a === 'canceledit') {
        if (P.dirty() && !(await PK.confirm({ title: a === 'clear' ? 'Form saaf karein?' : 'Edit chhodna hai?', html: 'Is form mein likha sab hat jayega.', okLabel: 'Haan', danger: false }))) return;
        D = { ...blank(), shop: shop() }; clearDraft(); drawForm();
      }
      else if (a === 'saveprint') submit(true);
      else if (a === 'newitem') {
        if (!PK.itemTools) return PK.show('stock');
        PK.itemTools.edit(null, () => {
          const last = (PK.state.items || []).slice().sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')) || Number(y.id) - Number(x.id))[0];
          const i = D.rows.findIndex((r) => !r.itemId && String(r.name).trim());
          if (last && i >= 0 && String(D.rows[i].name).trim().toLowerCase() === last.name.trim().toLowerCase()) setItem(i, last);
          else if (last) { const j = D.rows.findIndex((r) => !r.itemId && !String(r.name).trim()); if (j >= 0) setItem(j, last); else { D.rows.push(blankRow()); setItem(D.rows.length - 1, last); } }
          else drawRows();
        });
      }
      else if (a === 'go-stock') PK.show('stock');
    });
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });

    let busy = false;
    async function submit(print) {
      if (busy) return;
      showErr('');
      D.rows.forEach((r, i) => resolveItem(i));
      const rows = D.rows.filter((r) => r.itemId || String(r.name).trim() || num(r.qty) > 0);
      const sup = String(D.supplier || '').trim();
      if (!sup) { showErr('Supplier ka naam likhiye'); F('supplier').focus(); return; }
      if (!rows.length) { showErr('Kam se kam ek item daaliye'); focusRow(0, 'name'); return; }
      const bad = rows.find((r) => !itemOf(r.itemId));
      if (bad) { showErr(`“${bad.name}” stock list mein nahi hai — list se chuniye ya “+ Naya item” dabaiye`); return; }
      const noQty = rows.find((r) => !(num(r.qty) > 0)); if (noQty) { showErr(`${itemOf(noQty.itemId).name} ki qty likhiye`); return; }
      const noRate = rows.find((r) => !(num(r.rate) > 0)); if (noRate) { showErr(`${itemOf(noRate.itemId).name} ka rate likhiye`); return; }
      if (D.cur === 'CNY' && !(num(D.fx) > 0)) { showErr('1 ¥ = ₹ kitna — rate likhiye (jaise 12.10)'); F('fx').focus(); return; }
      const total = r2(rows.reduce((s, r) => s + lineCalc(r).total, 0));
      const paid = D.editId ? 0 : D.pay === 'paid' ? total : D.pay === 'part' ? num(D.paid) : 0;
      if (!D.editId && D.pay === 'part' && !(paid > 0)) { showErr('Kitna diya — amount likhiye'); F('paid').focus(); return; }
      if (paid > total + 0.01) { showErr(`Diya hua amount bill (${money(total, D.cur)}) se zyada hai`); return; }
      const data = { supplier_name: sup, supplier_bill_no: String(D.billNo || '').trim(), purchase_date: D.date || PK.u.today(), currency: D.cur, fx_rate: D.cur === 'CNY' ? num(D.fx) : 1,
        gst: gstOn(), update_cost: D.cost !== false, note: String(D.note || '').trim(), message: D.message || (P.aiOn() ? '' : 'Manual purchase'),
        lines: rows.map((r) => ({ item_id: String(r.itemId), qty: num(r.qty), rate: num(r.rate), name: itemOf(r.itemId).name })) };
      if (!D.editId) { data.paid = r2(paid); data.pay_mode = D.mode || 'cash'; }
      busy = true;
      const sb = el.querySelector('[data-psave]'); sb.disabled = true; sb.textContent = 'Save ho raha hai…';
      try {
        const res = D.editId
          ? await PK.sb.rpc('pk_edit_purchase', { p_client: shop(), p_id: Number(D.editId), p_data: data })
          : await PK.sb.rpc('pk_create_purchase', { p_client: shop(), p_data: data });
        if (res.error) throw new Error(/function .* does not exist|schema cache/i.test(res.error.message) ? 'Purchase ka database update abhi baaki hai (v27) — Pree Khata team se kahiye.' : res.error.message);
        const r = res.data || {};
        if (D.cur === 'CNY') P.saveFx(D.fx);
        PK.toast(`✅ Purchase ${r.ref_no || ''} ${D.editId ? 'update' : 'save'} · ${money(r.total, r.currency)}${r.currency === 'CNY' ? ` (${rs(r.total_inr)})` : ''}${r.status === 'paid' ? ' · Paid' : ` · ${money(r.due, r.currency)} baaki`} · stock badh gaya`);
        D = { ...blank(), shop: shop() }; clearDraft();
        drawForm();
        PK.emit && PK.emit('purchase:saved', r);
        await refresh();
        if (print && r.id) printPurchase(r.id);
        setTimeout(() => { const x = host && host.querySelector('[data-f="supplier"]'); if (x) x.focus(); }, 60);
      } catch (x) {
        showErr(x.message || String(x)); sb.disabled = false; sb.textContent = D.editId ? 'Changes save karo' : 'Save Purchase';
      } finally { busy = false; }
    }
    drawRows();
  }

  /* ---------------- Purchase Bills list ---------------- */
  async function loadList() {
    const box = host && host.querySelector('[data-plist]'); if (!box) return;
    const from = PK.u.addDays(PK.u.today(), -Number(filter || 0));
    const { data, error } = await PK.sb.from('purchases').select('*, purchase_lines(*)').eq('client_id', shop()).gte('purchase_date', from)
      .order('purchase_date', { ascending: false }).order('id', { ascending: false }).limit(1000);
    if (error) { box.innerHTML = `<div class="py-8 text-center text-red-700">${esc(/does not exist|schema cache/i.test(error.message) ? 'Purchase ka database update abhi baaki hai (v27).' : error.message)}</div>`; return; }
    list = data || [];
    drawKpis(); drawList();
  }
  const stateOf = (p) => {
    const due = r2(num(p.total) - num(p.paid));
    return p.payment_status === 'paid' ? ['green', 'Paid'] : p.payment_status === 'partial' ? ['blue', `Partial · ${money(due, p.currency)} baaki`] : ['red', 'Baaki / Unpaid'];
  };
  function drawList() {
    const box = host && host.querySelector('[data-plist]'); if (!box) return;
    const q = search.trim().toLowerCase();
    const rows = list.filter((p) => !q || `${p.ref_no} ${p.supplier_name} ${p.supplier_bill_no || ''} ${p.created_by_name || ''} ${(p.purchase_lines || []).map((l) => l.item_name).join(' ')}`.toLowerCase().includes(q));
    box.classList.remove('text-slate-400');
    if (!rows.length) { box.innerHTML = `<div class="py-12 text-center text-slate-500"><div class="font-semibold">Koi purchase bill nahi</div><div class="text-sm">Upar form se pehla purchase bill banaiye.</div></div>`; return; }
    const canE = PK.invoice ? PK.invoice.myPerm('edit') : true, canD = PK.invoice ? PK.invoice.myPerm('delete') : true;
    const sumInr = r2(rows.reduce((s, p) => s + num(p.total_inr), 0));
    box.innerHTML = `<div class="text-xs text-slate-500 mb-2">${nf(rows.length)} bill · kul ${rs(sumInr)}</div><table class="w-full"><thead><tr class="border-b border-slate-200">
      <th class="${PK.cls.th}">No.</th><th class="${PK.cls.th}">Supplier</th><th class="${PK.cls.th}">Items</th><th class="${PK.cls.th} text-right">Total</th><th class="${PK.cls.th}">Status</th><th class="${PK.cls.th}">By</th><th></th></tr></thead>
      <tbody>${rows.map((p) => { const [tone, label] = stateOf(p); const lines = p.purchase_lines || []; return `<tr class="border-b border-slate-100 align-top">
        <td class="${PK.cls.td} whitespace-nowrap"><div class="font-mono text-xs font-semibold">${esc(p.ref_no)}</div><div class="text-xs text-slate-500">${esc(PK.u.fmtDate(p.purchase_date))}</div>${p.supplier_bill_no ? `<div class="text-[11px] text-slate-500">Bill ${esc(p.supplier_bill_no)}</div>` : ''}</td>
        <td class="${PK.cls.td} font-semibold">${esc(p.supplier_name)}</td>
        <td class="${PK.cls.td} text-slate-600">${lines.map((l) => `${esc(nf(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''} × ${esc(l.item_name)}`).join('<br>')}</td>
        <td class="${PK.cls.td} text-right font-bold whitespace-nowrap">${money(p.total, p.currency)}${p.currency === 'CNY' ? `<div class="text-[11px] font-semibold text-slate-500">${rs(p.total_inr)} @ ${nf(p.fx_rate)}</div>` : ''}</td>
        <td class="${PK.cls.td}">${PK.badge(tone, label)}</td>
        <td class="${PK.cls.td} text-xs whitespace-nowrap">${esc(p.created_by_name || '—')}</td>
        <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5">
          ${p.payment_status !== 'paid' ? `<button type="button" data-ppay="${p.id}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-700 hover:bg-emerald-100">Pay</button>` : ''}
          <button type="button" data-pprint="${p.id}" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark hover:bg-blue-100">Print</button>
          ${canE ? `<button type="button" data-pedit="${p.id}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>` : ''}
          ${canD ? `<button type="button" data-pdel="${p.id}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>` : ''}</div></td></tr>`; }).join('')}</tbody></table>`;
    const byId = (id) => list.find((p) => String(p.id) === String(id));
    box.querySelectorAll('[data-ppay]').forEach((b) => (b.onclick = () => payForm(null, byId(b.dataset.ppay))));
    box.querySelectorAll('[data-pprint]').forEach((b) => (b.onclick = () => printPurchase(b.dataset.pprint)));
    box.querySelectorAll('[data-pedit]').forEach((b) => (b.onclick = () => startEdit(byId(b.dataset.pedit))));
    box.querySelectorAll('[data-pdel]').forEach((b) => (b.onclick = () => removePurchase(byId(b.dataset.pdel))));
  }
  async function startEdit(p) {
    if (!p) return;
    if (P.dirty() && !D.editId && !(await PK.confirm({ title: 'Form mein likha hat jayega', html: 'Abhi ke form mein likha sab hat kar ye purchase edit ke liye khulega.', okLabel: 'Theek hai', danger: false }))) return;
    const gst = (p.purchase_lines || []).some((l) => num(l.gst_amount) > 0) || !gstShop();
    D = { ...blank(), shop: shop(), editId: String(p.id), editRef: p.ref_no, editPaid: num(p.paid), supplier: p.supplier_name, billNo: p.supplier_bill_no || '', date: PK.u.dayKey(p.purchase_date),
      cur: p.currency, fx: p.currency === 'CNY' ? String(num(p.fx_rate)) : P.lastFx(), gst: p.currency === 'INR' ? gst : true, cost: true, note: p.note || '', message: p.message || '',
      rows: (p.purchase_lines || []).sort((a, b) => Number(a.id) - Number(b.id)).map((l) => { const it = (PK.state.items || []).find((i) => String(i.id) === String(l.item_ref)) || (PK.state.items || []).find((i) => i.name === l.item_name); return { itemId: it ? String(it.id) : '', name: it ? it.name : l.item_name, qty: String(num(l.qty)), rate: String(num(l.rate)) }; }) };
    if (!D.rows.length) D.rows = [blankRow()];
    saveDraft(); drawForm();
    const f = host.querySelector('[data-pform]'); if (f && f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function removePurchase(p) {
    if (!p) return;
    const ok = await PK.confirm({ title: `Purchase ${p.ref_no} delete karein?`, okLabel: 'Haan, delete karo',
      html: `<b>${esc(p.supplier_name)}</b> · ${money(p.total, p.currency)}<br>Is bill ka maal stock se wapas ghat jayega, supplier ka baaki kam hoga aur is bill ke payments hat jayenge.` });
    if (!ok) return;
    const { error } = await PK.sb.rpc('pk_delete_purchase', { p_client: shop(), p_id: Number(p.id) });
    if (error) { PK.toast(error.message, 'error'); return; }
    if (D && String(D.editId) === String(p.id)) { D = { ...blank(), shop: shop() }; clearDraft(); drawForm(); }
    PK.toast(`Purchase ${p.ref_no} delete ho gaya · stock kam kar diya`);
    await refresh();
  }

  /* ---------------- 💸 paid to a supplier ---------------- */
  function payForm(supplierName, p) {
    const sups = PK.state.suppliers || [];
    const s0 = p ? sups.find((x) => String(x.id) === String(p.supplier_id)) || supplierOf(p.supplier_name) : supplierOf(supplierName);
    const billDue = p ? r2(num(p.total) - num(p.paid)) : 0;
    const m = PK.modal({ title: p ? `Pay — ${p.ref_no} · ${p.supplier_name}` : '💸 Supplier ko diya', body: `
      <form class="space-y-3" autocomplete="off">
        ${p ? `<div class="bg-slate-50 rounded-xl p-3 text-sm grid grid-cols-3 gap-2 text-center">
            <div><div class="text-xs text-slate-500">Bill</div><b>${money(p.total, p.currency)}</b></div><div><div class="text-xs text-slate-500">Diya</div><b>${money(p.paid, p.currency)}</b></div><div><div class="text-xs text-slate-500">Baaki</div><b class="text-red-600">${money(billDue, p.currency)}</b></div></div>`
        : `<label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Supplier</span><div class="relative" data-ta-host><input name="sup" data-ta="supplier" required class="${PK.cls.input}" placeholder="Naam likhiye" value="${esc(s0 ? s0.name : '')}"></div><span data-sdue class="block text-xs text-slate-500 mt-1"></span></label>`}
        <div class="grid grid-cols-2 gap-3">
          ${p ? `<input type="hidden" name="cur" value="${esc(p.currency)}">` : `<label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Currency</span><select name="cur" class="${PK.cls.input}"><option value="INR">₹ Rupaye</option><option value="CNY">¥ Yuan</option></select></label>`}
          <label class="block ${p ? 'col-span-2' : ''}"><span class="block text-sm font-semibold text-slate-600 mb-1">Amount <span data-csym>${p ? sym(p.currency) : '₹'}</span></span><input name="amt" type="number" min="0" step="any" inputmode="decimal" required class="${PK.cls.input}" placeholder="${p ? esc(String(billDue)) : ''}"></label>
        </div>
        <div class="flex flex-wrap gap-2 items-center">
          <button type="button" data-fill class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hidden"></button>
          <select name="mode" class="h-9 rounded-lg border border-slate-300 px-2 text-sm bg-white"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select>
          <input name="note" maxlength="200" class="flex-1 min-w-[140px] h-9 rounded-lg border border-slate-300 px-2 text-sm" placeholder="Note (optional)">
        </div>
        <p class="text-xs text-slate-500">${p ? 'Is bill ka baaki kam hoga.' : 'Pehle purane bill paid honge (sabse purana pehle), phir purana baaki.'}</p>
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Payment save kariye</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]'), fill = m.el.querySelector('[data-fill]');
    const cur = () => f.elements.cur.value;
    const info = () => {
      let due = billDue;
      if (!p) {
        const s = supplierOf(f.elements.sup.value);
        m.el.querySelector('[data-sdue]').innerHTML = s ? (dueText(s) ? `Dena baaki: <b>${esc(dueText(s))}</b>` : 'Is supplier ka koi baaki nahi') : f.elements.sup.value.trim() ? 'Supplier list mein nahi hai' : '';
        if (s && num(s.due_cny) > 0 && !(num(s.due_inr) > 0) && cur() === 'INR') f.elements.cur.value = 'CNY';
        due = s ? num(cur() === 'CNY' ? s.due_cny : s.due_inr) : 0;
        m.el.querySelector('[data-csym]').textContent = sym(cur());
      }
      fill.classList.toggle('hidden', !(due > 0)); fill.textContent = `Poora ${money(due, cur())}`; fill.dataset.v = String(due);
    };
    fill.onclick = () => { f.elements.amt.value = fill.dataset.v; f.elements.amt.focus(); };
    if (!p) { f.elements.sup.addEventListener('input', info); f.elements.cur.addEventListener('change', info); f.addEventListener('pk-pick', () => { info(); f.elements.amt.focus(); }); }
    info();
    setTimeout(() => (p || s0 ? f.elements.amt : f.elements.sup).focus(), 40);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const amt = num(f.elements.amt.value);
      const s = p ? null : supplierOf(f.elements.sup.value);
      if (!p && !s) { err.textContent = 'Supplier list mein se chuniye'; err.classList.remove('hidden'); return; }
      if (!(amt > 0)) { err.textContent = 'Amount likhiye'; err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
      const { data, error } = await PK.sb.rpc('pk_pay_supplier', { p_client: shop(), p_supplier: p ? p.supplier_name : s.name, p_amount: amt, p_currency: cur(), p_mode: f.elements.mode.value, p_note: f.elements.note.value.trim() || null, p_purchase: p ? Number(p.id) : null });
      if (error) { err.textContent = error.message; err.classList.remove('hidden'); btn.disabled = false; return; }
      m.close();
      PK.toast(`✅ ${data.supplier_name} ko ${money(data.paid, data.currency)} diye · baaki ${[num(data.due_inr) > 0 ? rs(data.due_inr) : '', num(data.due_cny) > 0 ? yen(data.due_cny) : ''].filter(Boolean).join(' + ') || 'kuch nahi'}`);
      await refresh();
    };
  }

  /* ---------------- 🏭 suppliers ---------------- */
  function suppliersModal() {
    const m = PK.modal({ title: '🏭 Suppliers', wide: true, body: `
      <div class="flex flex-wrap gap-2 mb-3"><input data-sq class="${PK.cls.input} !h-10 flex-1 min-w-[160px]" placeholder="Naam / phone search"><button type="button" data-snew class="${PK.cls.btnSm} bg-wa text-white h-10">+ Naya supplier</button></div>
      <div data-slist class="overflow-x-auto text-sm"></div>` });
    let q = '';
    const draw = () => {
      const all = (PK.state.suppliers || []).filter((s) => !q || `${s.name} ${s.phone || ''} ${s.country || ''}`.toLowerCase().includes(q));
      const box = m.el.querySelector('[data-slist]');
      if (!all.length) { box.innerHTML = '<div class="py-8 text-center text-slate-500">Koi supplier nahi — purchase bill save karte hi supplier apne aap ban jata hai.</div>'; return; }
      box.innerHTML = `<table class="w-full"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Supplier</th><th class="${PK.cls.th}">Phone</th><th class="${PK.cls.th} text-right">Dena ₹</th><th class="${PK.cls.th} text-right">Dena ¥</th><th></th></tr></thead>
        <tbody>${all.map((s) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} font-semibold">${esc(s.name)}${s.country ? `<div class="text-xs text-slate-500">${esc(s.country)}</div>` : ''}</td><td class="${PK.cls.td}">${esc(s.phone || '—')}</td>
          <td class="${PK.cls.td} text-right font-semibold ${num(s.due_inr) > 0 ? 'text-red-700' : 'text-slate-400'}">${rs(s.due_inr)}</td><td class="${PK.cls.td} text-right font-semibold ${num(s.due_cny) > 0 ? 'text-red-700' : 'text-slate-400'}">${yen(s.due_cny)}</td>
          <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5">${num(s.due_inr) > 0 || num(s.due_cny) > 0 ? `<button type="button" data-spay="${s.id}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-700">Pay</button>` : ''}<button type="button" data-sedit="${s.id}" class="${PK.cls.btnSm} bg-slate-100">Edit</button></div></td></tr>`).join('')}</tbody></table>`;
      box.querySelectorAll('[data-spay]').forEach((b) => (b.onclick = () => { const s = (PK.state.suppliers || []).find((x) => String(x.id) === b.dataset.spay); m.close(); payForm(s && s.name, null); }));
      box.querySelectorAll('[data-sedit]').forEach((b) => (b.onclick = () => { const s = (PK.state.suppliers || []).find((x) => String(x.id) === b.dataset.sedit); m.close(); supplierForm(s); }));
    };
    m.el.querySelector('[data-sq]').oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
    m.el.querySelector('[data-snew]').onclick = () => { m.close(); supplierForm(null); };
    draw();
  }
  function supplierForm(s) {
    const NEW = !s;
    const m = PK.modal({ title: NEW ? '+ Naya supplier' : `Edit — ${s.name}`, body: `
      <form class="space-y-3" autocomplete="off">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Naam</span><input name="name" required maxlength="80" class="${PK.cls.input}" value="${esc(s ? s.name : '')}" ${NEW ? '' : 'readonly title="Naam purane bills par hai — badalna ho to naya supplier banaiye"'}></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Phone / WeChat</span><input name="phone" maxlength="30" class="${PK.cls.input}" value="${esc(s ? s.phone || '' : '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Country</span><input name="country" maxlength="40" class="${PK.cls.input}" value="${esc(s ? s.country || '' : '')}" placeholder="India / China"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GSTIN</span><input name="gstin" maxlength="15" class="${PK.cls.input} font-mono uppercase" value="${esc(s ? s.gstin || '' : '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Address / City</span><input name="address" maxlength="160" class="${PK.cls.input}" value="${esc(s ? s.address || '' : '')}"></label>
        </div>
        ${NEW ? `<div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Purana baaki ₹ (optional)</span><input name="due_inr" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Purana baaki ¥ (optional)</span><input name="due_cny" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}"></label></div>` : ''}
        <p data-err class="text-sm text-red-700 hidden" role="alert"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${NEW ? 'Supplier add karo' : 'Save'}</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    setTimeout(() => f.elements[NEW ? 'name' : 'phone'].focus(), 40);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const row = { phone: f.elements.phone.value.trim() || null, country: f.elements.country.value.trim() || null, gstin: f.elements.gstin.value.replace(/\s/g, '').toUpperCase() || null, address: f.elements.address.value.trim() || null };
      const btn = f.querySelector('button'); btn.disabled = true;
      let res;
      if (NEW) {
        const name = f.elements.name.value.trim();
        if (!name) { err.textContent = 'Naam likhiye'; err.classList.remove('hidden'); btn.disabled = false; return; }
        if (supplierOf(name)) { err.textContent = `${name} pehle se list mein hai`; err.classList.remove('hidden'); btn.disabled = false; return; }
        res = await PK.sb.from('suppliers').insert({ ...row, client_id: Number(shop()), name, due_inr: Math.max(0, r2(num(f.elements.due_inr.value))), due_cny: Math.max(0, r2(num(f.elements.due_cny.value))) }).select();
      } else res = await PK.sb.from('suppliers').update(row).eq('id', s.id).select();
      if (res.error) { err.textContent = res.error.message; err.classList.remove('hidden'); btn.disabled = false; return; }
      m.close(); PK.toast(NEW ? 'Supplier add ho gaya' : 'Supplier save ho gaya');
      await P.loadSuppliers(); drawKpis(); if (host && host.querySelector('[data-sinfo]')) drawForm();
    };
  }

  /* ---------------- print ---------------- */
  async function printPurchase(id) {
    const { data, error } = await PK.sb.from('purchases').select('*, purchase_lines(*)').eq('client_id', shop()).eq('id', Number(id)).maybeSingle();
    if (error || !data) { PK.toast(error ? error.message : 'Purchase bill nahi mila', 'error'); return; }
    const p = data, c = PK.client() || {}, lines = (p.purchase_lines || []).sort((a, b) => Number(a.id) - Number(b.id));
    const s = (PK.state.suppliers || []).find((x) => String(x.id) === String(p.supplier_id));
    const G = num(p.gst_amount) > 0, [tone, label] = stateOf(p);
    const share = `*${c.business_name || ''}* — Purchase ${p.ref_no}\nDate: ${PK.u.fmtDate(p.purchase_date)}\nSupplier: ${p.supplier_name}${p.supplier_bill_no ? ` (bill ${p.supplier_bill_no})` : ''}\n\n${lines.map((l) => `• ${nf(l.qty)}${l.unit ? ' ' + l.unit : ''} × ${l.item_name} @ ${money(l.rate, p.currency)} = ${money(l.total, p.currency)}`).join('\n')}\n\n*Total: ${money(p.total, p.currency)}*${p.currency === 'CNY' ? ` (= ${rs(p.total_inr)} @ ₹${nf(p.fx_rate)})` : ''}`;
    const m = PK.modal({ title: 'Purchase Bill', wide: true, body: `
      <div class="print-area border border-slate-200 rounded-2xl p-4 sm:p-6 text-[15px]">
        <div class="flex flex-wrap justify-between gap-3 border-b-2 border-slate-800 pb-3">
          <div class="flex items-center gap-3">${PK.logoHTML ? PK.logoHTML(c, 56) : ''}
            <div><div class="font-head text-2xl font-extrabold leading-tight">${esc(c.business_name)}</div>
            <div class="text-sm text-slate-600">${esc([c.address, c.place, c.pincode].filter(Boolean).join(', ') || c.owner_name || '')}</div>
            ${G && c.gstin ? `<div class="text-xs text-slate-500 font-mono">GSTIN ${esc(c.gstin)}</div>` : ''}</div></div>
          <div class="text-right"><div class="font-head text-lg font-bold uppercase">Purchase Bill</div>
            <div class="text-sm font-bold">No. ${esc(p.ref_no)}</div>
            <div class="text-sm text-slate-600 whitespace-nowrap">${esc(PK.u.fmtDate(p.purchase_date))}</div>
            ${p.currency === 'CNY' ? '<div class="text-xs font-bold text-red-700">Currency: ¥ RMB</div>' : ''}</div>
        </div>
        <div class="py-3 text-sm"><span class="text-slate-500">Supplier:</span> <b>${esc(p.supplier_name)}</b>${s && s.phone ? ` · ${esc(s.phone)}` : ''}${s && s.gstin ? ` · <span class="font-mono">${esc(s.gstin)}</span>` : ''}${p.supplier_bill_no ? ` · <span class="text-slate-500">Supplier bill</span> <b class="font-mono">${esc(p.supplier_bill_no)}</b>` : ''}</div>
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead><tr class="bg-slate-100"><th class="p-2 text-left">#</th><th class="p-2 text-left">Item</th><th class="p-2 text-right">Qty</th><th class="p-2 text-right">Rate</th>${G ? '<th class="p-2 text-right">GST</th>' : ''}<th class="p-2 text-right">Amount</th></tr></thead>
          <tbody>${lines.map((l, i) => `<tr class="border-b border-slate-200"><td class="p-2">${i + 1}</td><td class="p-2 font-medium">${esc(l.item_name)}</td><td class="p-2 text-right whitespace-nowrap">${esc(nf(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''}</td><td class="p-2 text-right whitespace-nowrap">${money(l.rate, p.currency)}</td>${G ? `<td class="p-2 text-right whitespace-nowrap">${nf(l.gst_percent)}% · ${money(l.gst_amount, p.currency)}</td>` : ''}<td class="p-2 text-right font-semibold whitespace-nowrap">${money(l.total, p.currency)}</td></tr>`).join('')}</tbody>
        </table></div>
        <div class="flex flex-wrap justify-between gap-4 mt-4">
          <div class="text-sm max-w-sm">${p.currency === 'INR' && PK.u.inWords ? `<div class="text-slate-500">Amount in words</div><div class="font-semibold">${esc(PK.u.inWords(p.total))}</div>` : ''}
            <div class="mt-2">${PK.badge(tone, label)}${num(p.paid) > 0 && p.payment_status !== 'paid' ? ` <span class="text-xs text-slate-500">Diya ${money(p.paid, p.currency)}</span>` : ''}</div></div>
          <div class="text-sm min-w-[220px]">
            ${G ? `<div class="flex justify-between"><span>Taxable value</span><span>${money(p.subtotal, p.currency)}</span></div><div class="flex justify-between"><span>GST</span><span>${money(p.gst_amount, p.currency)}</span></div>` : ''}
            <div class="flex justify-between border-t-2 border-slate-800 mt-1 pt-1 text-lg font-bold"><span>Kul / Total</span><span>${money(p.total, p.currency)}</span></div>
            ${p.currency === 'CNY' ? `<div class="flex justify-between text-slate-600"><span>₹ value (1 ¥ = ₹${esc(nf(p.fx_rate))})</span><span class="font-semibold">${rs(p.total_inr)}</span></div>` : ''}
          </div>
        </div>
        <div class="mt-4 text-sm"><span class="text-slate-500">Entry by:</span> <b>${esc(p.created_by_name || '—')}</b>${p.edited_by_name ? ` · <span class="text-slate-500">Edited by</span> <b>${esc(p.edited_by_name)}</b>` : ''}</div>
        ${p.note ? `<div class="mt-1 text-xs text-slate-500">Note: ${esc(p.note)}</div>` : ''}
      </div>
      <div class="flex flex-wrap gap-2 mt-4 no-print">
        <button type="button" data-print class="${PK.cls.btn} bg-ink text-white hover:bg-slate-700">Print</button>
        <button type="button" data-share class="${PK.cls.btn} bg-emerald-600 text-white hover:bg-emerald-700">Share / WhatsApp</button>
      </div>` });
    m.el.querySelector('[data-print]').onclick = () => window.print();
    m.el.querySelector('[data-share]').onclick = async () => {
      if (navigator.share) { try { await navigator.share({ text: share }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      window.open(`https://wa.me/?text=${encodeURIComponent(share)}`, '_blank', 'noopener');
    };
    setTimeout(() => { try { window.print(); } catch (e) { /* print not available */ } }, 350);
  }
  P.print = printPurchase;
})(window.PK);
