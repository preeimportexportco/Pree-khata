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
  const blank = () => ({ supplier: '', billNo: '', date: PK.u.today(), cur: 'INR', fx: P.lastFx(), gst: true, cost: true, pay: '', paid: '', mode: 'cash', note: '', message: '', rows: [blankRow()], editId: null, editRef: '', editPaid: 0 });
  const loadDraft = () => { try { const o = JSON.parse(LS.get(K.draft()) || 'null'); return o && Array.isArray(o.rows) ? o : null; } catch (e) { return null; } };
  const saveDraft = () => { if (D) LS.set(K.draft(), JSON.stringify(D)); };
  const clearDraft = () => LS.del(K.draft());

  const itemOf = (id) => (PK.state.items || []).find((i) => String(i.id) === String(id)) || null;
  const gstShop = () => !!(PK.client() || {}).gst_enabled;
  const gstOn = (d = D) => gstShop() && d.cur === 'INR' && d.gst !== false;
  const fxOf = (d = D) => (d.cur === 'CNY' ? num(d.fx) : 1);
  const lineCalc = (r, d = D) => {
    const it = itemOf(r.itemId), qty = num(r.qty), rate = num(r.rate), taxable = r2(qty * rate);
    const pct = gstOn(d) && it ? num(it.gst_percent) : 0, tax = r2((taxable * pct) / 100);
    return { it, qty, rate, taxable, pct, tax, total: r2(taxable + tax) };
  };
  /** default purchase rate of an item in the bill currency */
  const defRate = (it, d = D) => {
    const pr = num(it && it.purchase_rate);
    if (!(pr > 0)) return '';
    if (d.cur === 'CNY') { const fx = num(d.fx); return fx > 0 ? String(r2(pr / fx)) : ''; }
    return String(r2(pr));
  };
  /** checks a draft (form or chat card) → { err, field } or { data, total } ready for the database */
  function checkDraft(d) {
    const rows = d.rows.filter((r) => r.itemId || String(r.name).trim() || num(r.qty) > 0);
    const sup = String(d.supplier || '').trim();
    if (!sup) return { err: 'Supplier ka naam likhiye', field: 'supplier' };
    if (!rows.length) return { err: 'Kam se kam ek item daaliye', field: 'item' };
    const bad = rows.find((r) => !itemOf(r.itemId));
    if (bad) return { err: `“${bad.name}” stock list mein nahi hai — list se chuniye ya “+ Naya item” dabaiye`, field: 'item' };
    const noQty = rows.find((r) => !(num(r.qty) > 0)); if (noQty) return { err: `${itemOf(noQty.itemId).name} ki qty likhiye`, field: 'qty' };
    const noRate = rows.find((r) => !(num(r.rate) > 0)); if (noRate) return { err: `${itemOf(noRate.itemId).name} ka rate likhiye`, field: 'rate' };
    if (d.cur === 'CNY' && !(num(d.fx) > 0)) return { err: '1 ¥ = ₹ kitna — rate likhiye (jaise 12.10)', field: 'fx' };
    const total = r2(rows.reduce((t, r) => t + lineCalc(r, d).total, 0));
    if (!d.editId && !d.pay) return { err: 'Payment chuniye — Poora diya, Sab baaki ya Kuch diya', field: 'pay' };   // v65: never "paid" by itself
    const paid = d.editId ? 0 : d.pay === 'paid' ? total : d.pay === 'part' ? num(d.paid) : 0;
    if (!d.editId && d.pay === 'part' && !(paid > 0)) return { err: 'Kitna diya — amount likhiye', field: 'paid' };
    if (paid > total + 0.01) return { err: `Diya hua amount bill (${money(total, d.cur)}) se zyada hai`, field: 'paid' };
    const data = { supplier_name: sup, supplier_bill_no: String(d.billNo || '').trim(), purchase_date: d.date || PK.u.today(), currency: d.cur, fx_rate: d.cur === 'CNY' ? num(d.fx) : 1,
      gst: gstOn(d), update_cost: d.cost !== false, note: String(d.note || '').trim(), message: d.message || 'Manual purchase',
      lines: rows.map((r) => ({ item_id: String(r.itemId), qty: num(r.qty), rate: num(r.rate), name: itemOf(r.itemId).name })) };
    if (!d.editId) { data.paid = r2(paid); data.pay_mode = d.mode || 'cash'; }
    return { data, total };
  }
  /** saves a checked draft → the database result */
  async function sendDraft(d, data) {
    const res = d.editId
      ? await PK.sb.rpc('pk_edit_purchase', { p_client: shop(), p_id: Number(d.editId), p_data: data })
      : await PK.sb.rpc('pk_create_purchase', { p_client: shop(), p_data: data });
    if (res.error) throw new Error(/function .* does not exist|schema cache/i.test(res.error.message) ? 'Purchase ka database update abhi baaki hai (v27) — Pree Khata team se kahiye.' : res.error.message);
    if (d.cur === 'CNY') P.saveFx(d.fx);
    const r = res.data || {};
    if (PK.emit) PK.emit('purchase:saved', r);
    return r;
  }
  const savedText = (r, edited) => `✅ Purchase ${r.ref_no || ''} ${edited ? 'update' : 'save'} · ${money(r.total, r.currency)}${r.currency === 'CNY' ? ` (${rs(r.total_inr)})` : ''}${r.status === 'paid' ? ' · Paid' : ` · ${money(r.due, r.currency)} baaki`} · stock badh gaya`;

  /* ---------------- the Purchase tab ---------------- */
  let host = null, envRef = {}, list = [], filter = '30', search = '';
  let stopRecNow = null;
  if (PK.on) PK.on('view:changed', () => { if (stopRecNow) { try { stopRecNow(); } catch (e) { /* ignore */ } stopRecNow = null; } });
  P.mount = async (el, env = {}) => {
    host = el; envRef = env;
    D = D && D.shop === shop() ? D : { ...blank(), ...(loadDraft() || {}), shop: shop() };
    if (!D.editId) D.cur = 'INR';   // v57: new purchases in ₹ only
    if (!D.fx) D.fx = P.lastFx();
    const AI = P.aiOn();
    el.innerHTML = `
      <div data-pkpi class="grid grid-cols-3 gap-2 sm:gap-4"></div>
      ${AI ? `<section data-pai class="${PK.cls.card} overflow-hidden flex flex-col"></section>` : `<section data-pform class="${PK.cls.card} p-4 sm:p-5"></section>`}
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
    if (AI) drawChat(el.querySelector('[data-pai]')); else drawForm();
    try { await P.loadSuppliers(); } catch (e) { PK.toast(e.message, 'error'); }
    drawKpis();
    if (AI && chatRedraw) chatRedraw();   // supplier list loaded → card hints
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
    const card = (bg, label, value, sub, act) => `<button type="button" ${act ? `data-pk="${act}"` : ''} class="text-left rounded-2xl p-2.5 sm:p-4 ${bg} border border-white hover:shadow-md transition min-w-0">
        <div class="text-[11px] sm:text-sm font-semibold text-slate-600 leading-tight truncate">${label}</div>
        <div class="font-head font-extrabold mt-1 sm:mt-2 leading-none whitespace-nowrap truncate text-base sm:text-2xl">${value}</div>
        <div class="text-[10px] sm:text-xs text-slate-500 mt-1 truncate">${sub}</div></button>`;
    const nDue = sups.filter((s) => num(s.due_inr) > 0 || num(s.due_cny) > 0).length;
    box.innerHTML = card('bg-violet-50', 'Aaj ki Kharid', rs(todayInr), `${nf(today.length)} bill aaj`, '') +
      card('bg-red-50', 'Supplier ko dena', dueInr > 0 || !(dueCny > 0) ? rs(dueInr) : yen(dueCny), dueCny > 0 && dueInr > 0 ? `+ ${yen(dueCny)}` : `${nf(nDue)} supplier`, 'suppliers') +
      card('bg-emerald-50', 'Suppliers', nf(sups.length), 'List · dues · pay', 'suppliers');
    box.querySelectorAll('[data-pk="suppliers"]').forEach((b) => (b.onclick = () => suppliersModal()));
  }

  /* ---------------- AI side: a chat — speak / type, the AI answers with a purchase card ---------------- */
  const chatKey = () => `pk.pchat.${uid()}.${shop()}`;
  let chat = null, chatRedraw = null;
  const loadChat = () => {
    try { const o = JSON.parse(LS.get(chatKey()) || 'null'); if (o && Array.isArray(o.list) && Date.now() - o.at < 3 * 24 * 3600 * 1000) return o.list.map((m) => { const x = m.status === 'saving' ? { ...m, status: 'pending' } : m; if (x.d && x.status === 'pending') x.d.cur = 'INR'; return x; }); } catch (e) { /* ignore */ }
    return null;
  };
  const saveChat = () => { if (chat) LS.set(chatKey(), JSON.stringify({ at: Date.now(), list: chat.slice(-40) })); };
  const hello = () => ({ from: 'bot', time: hhmm(), text: 'Namaste! 🛒 Kharid ka bill bolkar ya likhkar bataiye — supplier, maal, qty, rate.\nJaise: “Sharma Traders se 20 carton bottle 450 ka liya, 2000 de diye”.\nMain card banaunga — check karke ✅ Save dabaiye.' });
  const hhmm = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const pendingCard = () => { if (!chat) return -1; for (let i = chat.length - 1; i >= 0; i--) if (chat[i].kind === 'card' && chat[i].status === 'pending') return i; return -1; };
  P.dirty = () => P.tab() === 'purchase' && (P.aiOn() ? pendingCard() >= 0 : !!(D && (D.editId || String(D.supplier).trim() || D.rows.some((r) => r.itemId || String(r.name).trim()))));

  function drawChat(box) {
    if (!box) return;
    chat = chat && chat._shop === shop() ? chat : Object.assign(loadChat() || [hello()], { _shop: shop() });
    if (!chat.length) chat.push(hello());
    box.innerHTML = `
      <div class="px-4 py-3 border-b border-slate-100 flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-violet-50 text-violet-700 grid place-items-center text-lg" aria-hidden="true">🤖</div>
        <div class="flex-1 min-w-0"><div class="font-head font-bold leading-tight">AI Kharid Chat</div><div class="text-xs text-slate-500 truncate">Bolo ya likho — AI purchase card banayega</div></div>
        <button type="button" data-cclear class="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200">Chat saaf</button>
      </div>
      <div data-cmsgs class="chatbg h-[58vh] min-h-[340px] max-h-[640px] overflow-y-auto p-3 space-y-2" aria-live="polite"></div>
      <div class="border-t border-slate-100 bg-white px-3 pt-2 pb-1 flex gap-2 overflow-x-auto">${['Sharma Traders se 20 carton bottle 450 ka liya, payment baaki', 'Verma Agency se 50 piece cap 12 ka, payment baaki', 'Gupta ji se 10 bori cement 360, 2000 de diye'].map((t) => `<button type="button" data-cex class="flex-none text-xs font-semibold rounded-full px-3 py-1.5 border border-violet-200 bg-violet-50 text-violet-800 whitespace-nowrap hover:bg-violet-100">${esc(t)}</button>`).join('')}</div>
      <div data-crec class="hidden px-3 pt-2"></div>
      <form data-cform class="flex items-end gap-1.5 sm:gap-2 p-3">
        <textarea data-cin rows="1" autocomplete="off" enterkeyhint="send" aria-label="Message" class="flex-1 min-h-[48px] max-h-36 py-3 px-4 rounded-3xl border border-slate-300 text-base leading-6 bg-white resize-none focus:outline-none focus:ring-2 focus:ring-violet-300 focus:border-violet-400" placeholder="Bolo ya likho: supplier, maal, qty, rate…"></textarea>
        <button type="button" data-cmic aria-label="Bolkar bhejo" class="w-12 h-12 rounded-full grid place-items-center flex-none bg-white border border-slate-300 text-slate-700 hover:bg-slate-50">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
        <button type="submit" data-csend aria-label="Bhejo" class="w-12 h-12 rounded-full bg-violet-600 text-white grid place-items-center flex-none hover:bg-violet-700">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      </form>`;
    const msgs = box.querySelector('[data-cmsgs]'), form = box.querySelector('[data-cform]'), inp = box.querySelector('[data-cin]');
    const fit = () => { inp.style.height = 'auto'; inp.style.height = `${Math.min(inp.scrollHeight, 144)}px`; };
    inp.addEventListener('input', fit);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    box.querySelectorAll('[data-cex]').forEach((b) => (b.onclick = () => { inp.value = b.textContent; fit(); inp.focus(); }));
    box.querySelector('[data-cclear]').onclick = async () => {
      if (pendingCard() >= 0 && !(await PK.confirm({ title: 'Chat saaf karein?', html: 'Bina save kiya purchase card bhi hat jayega.', okLabel: 'Haan, saaf karo', danger: false }))) return;
      chat = Object.assign([hello()], { _shop: shop() }); saveChat(); draw();
    };
    const push = (m) => { chat.push({ time: hhmm(), ...m }); saveChat(); draw(); };

    /* ---- drawing ---- */
    function draw() {
      msgs.innerHTML = chat.map((m, i) => `
        <div class="flex ${m.from === 'me' ? 'justify-end' : 'justify-start'}">
          <div class="max-w-[94%] rounded-2xl px-3 py-2 shadow-sm ${m.from === 'me' ? 'bg-violet-600 text-white rounded-tr-md' : 'bg-white rounded-tl-md'}">
            ${m.kind === 'card' ? cardHTML(m, i) : m.kind === 'typing' ? '<p class="text-sm text-slate-500 inline-flex items-center gap-1.5"><span class="pk-dots"><i></i><i></i><i></i></span>Samajh raha hoon…</p>' : `<p class="text-[15px] whitespace-pre-wrap">${esc(m.text)}</p>`}
            <div class="text-[11px] ${m.from === 'me' ? 'text-violet-100' : 'text-slate-400'} text-right mt-0.5">${esc(m.time || '')}</div>
          </div></div>`).join('');
      msgs.scrollTop = msgs.scrollHeight;
    }
    const chip = (attrs, label, on, tone = 'violet') => `<button type="button" ${attrs} class="text-xs font-semibold rounded-full px-2.5 py-1 border ${on ? (tone === 'green' ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-violet-300 bg-violet-50 text-violet-800') : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}">${on ? '● ' : ''}${label}</button>`;
    function cardHTML(m, i) {
      const d = m.d;
      if (m.status === 'done') return `<div class="text-[15px] space-y-1.5 min-w-[240px]"><div class="font-semibold text-emerald-700">${esc(m.result || 'Save ho gaya')}</div>
        <div class="text-sm text-slate-600">${esc(d.supplier)} · ${d.rows.filter((r) => r.itemId).map((r) => `${nf(num(r.qty))} × ${esc((itemOf(r.itemId) || {}).name || r.name)}`).join(', ')}</div>
        ${m.pid ? `<div class="flex gap-1.5 pt-1"><button type="button" data-cprint="${m.pid}" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark">🖨 Print</button></div>` : ''}</div>`;
      if (m.status === 'cancelled') return `<p class="text-sm text-slate-500">Purchase card cancel kiya (${esc(d.supplier || '—')}) <button type="button" data-cundo="${i}" class="${PK.cls.btnSm} ml-1 bg-amber-50 border border-amber-300 text-amber-800">↩ Wapas lao</button></p>`;
      const sup = supplierOf(d.supplier), G = gstOn(d), fx = fxOf(d);
      let sub = 0, tax = 0;
      const lines = d.rows.map((r, li) => {
        const L = lineCalc(r, d);
        if (!L.it) {
          const cands = (((PK.typeahead && PK.typeahead.rank('item', r.name)) || []).slice(0, 3));
          return `<div class="rounded-xl bg-amber-50 border border-amber-200 p-2 text-sm space-y-1.5">
            <div><b>“${esc(r.name)}”</b> ${nf(num(r.qty))} — ${cands.length ? 'kaunsa item?' : 'stock list mein nahi hai'}</div>
            <div class="flex flex-wrap gap-1.5">${cands.map((x) => chip(`data-cpick="${i}-${li}" data-iid="${esc(x.id)}"`, esc(x.name), false)).join('')}
              ${chip(`data-cnew="${i}-${li}"`, cands.length ? '+ Naya item / aur dekho' : '+ Naya item add karo', true, 'green')}${chip(`data-cdrop="${i}-${li}"`, '✕ Hatao', false)}</div></div>`;
        }
        sub += L.taxable; tax += L.tax;
        return `<div class="text-sm py-1.5 border-b border-slate-100 last:border-0" data-cl="${i}-${li}">
          <div class="flex flex-wrap items-center gap-1.5"><span class="font-semibold">${esc(L.it.name)}</span>
            <input data-cqty="${i}-${li}" type="number" min="0" step="any" inputmode="decimal" aria-label="${esc(L.it.name)} qty" class="w-16 h-8 px-1.5 border border-slate-300 rounded-md text-sm font-semibold bg-white" value="${esc(r.qty)}"><span class="text-xs text-slate-500">${esc(L.it.unit || '')} ×</span>
            <span class="text-xs font-bold">${sym(d.cur)}</span><input data-crate="${i}-${li}" type="number" min="0" step="any" inputmode="decimal" aria-label="${esc(L.it.name)} rate" placeholder="rate?" class="w-20 h-8 px-1.5 border ${num(r.rate) > 0 ? 'border-slate-300' : 'border-red-500 ring-2 ring-red-100'} rounded-md text-sm font-semibold bg-white" value="${esc(r.rate)}">
            <b class="ml-auto whitespace-nowrap" data-camt="${i}-${li}">${money(L.total, d.cur)}</b>
            <button type="button" data-cdrop="${i}-${li}" class="w-7 h-7 rounded-full text-red-600 hover:bg-red-50" aria-label="${esc(L.it.name)} hatao">✕</button></div>
          <div class="text-[11px] text-slate-500">stock ${nf(L.it.stock)} → ${nf(r2(num(L.it.stock) + L.qty))}${G ? ` · GST ${nf(L.pct)}%` : ''}${num(L.it.purchase_rate) > 0 ? ` · pichhla kharid ${rs(L.it.purchase_rate)}` : ''}</div></div>`;
      }).join('');
      const total = r2(sub + tax), chk = checkDraft(d);
      return `<div class="text-[15px] space-y-2 min-w-[250px]" data-card="${i}">
        <div class="text-[11px] font-bold text-violet-600">🛒 PURCHASE · AI se samjha</div>
        <div class="text-sm"><span class="text-slate-500">Supplier:</span> <b>${esc(d.supplier || '—')}</b> ${sup ? (dueText(sup) ? `<span class="text-xs text-slate-500">(pehle se dena ${esc(dueText(sup))})</span>` : '') : d.supplier ? '<span class="text-xs text-amber-700">(naya — save par add hoga)</span>' : ''}
          ${chip(`data-csup="${i}"`, 'badlo', false)}</div>
        ${d.billNo ? `<div class="text-xs text-slate-500">Supplier bill: <b class="font-mono">${esc(d.billNo)}</b></div>` : ''}
        <div>${lines}</div>
        <div class="flex justify-between font-bold border-t border-slate-200 pt-1"><span>Kul / Total</span><span data-ctot="${i}">${money(total, d.cur)}${d.cur === 'CNY' && fx > 0 ? ` <span class="text-xs font-semibold text-slate-500">(${rs(r2(total * fx))})</span>` : ''}</span></div>
        <div class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-slate-500">Payment:</span>
          ${chip(`data-cpay="${i}" data-v="paid"`, 'Poora diya', d.pay === 'paid', 'green')}${chip(`data-cpay="${i}" data-v="unpaid"`, 'Sab baaki', d.pay === 'unpaid')}${chip(`data-cpay="${i}" data-v="part"`, 'Kuch diya', d.pay === 'part')}
          ${d.pay === 'part' ? `<input data-cpaid="${i}" type="number" min="0" step="any" inputmode="decimal" aria-label="Kitna diya" class="w-24 h-8 px-1.5 border border-slate-300 rounded-md text-sm font-semibold bg-white" value="${esc(d.paid)}" placeholder="${sym(d.cur)} kitna">` : ''}</div>
        ${d.pay !== 'unpaid' ? `<div class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-slate-500">Kaise diya:</span>${[['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank'], ['cheque', 'Cheque']].map(([v, l]) => chip(`data-cmode="${i}" data-v="${v}"`, l, (d.mode || 'cash') === v, 'green')).join('')}</div>` : ''}
        ${d.pay !== 'paid' ? `<div class="text-[11px] ${d.pay === 'unpaid' ? 'text-red-700' : 'text-slate-500'}">Supplier ko baaki: <b data-cdue="${i}">${money(Math.max(0, r2(total - (d.pay === 'part' ? num(d.paid) : 0))), d.cur)}</b></div>` : ''}
        ${m.status === 'saving' ? '<p class="text-sm text-slate-500">Save ho raha hai…</p>' : `
        <div class="grid grid-cols-3 gap-1.5 pt-1">
          <button type="button" data-csave="${i}" ${chk.err ? 'disabled' : ''} class="${PK.cls.btn} !px-1 min-h-[42px] text-[13px] bg-wa text-white hover:bg-wa-dark disabled:opacity-50">✅ Save</button>
          <button type="button" data-cform="${i}" class="${PK.cls.btn} !px-1 min-h-[42px] text-[13px] bg-white border border-slate-300">✏️ Form</button>
          <button type="button" data-cno="${i}" class="${PK.cls.btn} !px-1 min-h-[42px] text-[13px] bg-white border border-slate-300">✕ Cancel</button></div>
        <div data-cerr="${i}" class="text-[11px] font-semibold text-amber-700 ${chk.err ? '' : 'hidden'}">⚠ ${esc(chk.err || '')}</div>
        <div class="text-[11px] text-slate-500">“Haan” / “save” likhkar bhi save kar sakte hain</div>`}
      </div>`;
    }
    /* totals of one card updated in place while typing (boxes are not redrawn — cursor stays) */
    function updateCard(i) {
      const m = chat[i]; if (!m || !m.d) return;
      const d = m.d; let sub = 0, tax = 0;
      d.rows.forEach((r, li) => { const L = lineCalc(r, d); if (!L.it) return; sub += L.taxable; tax += L.tax; const a = msgs.querySelector(`[data-camt="${i}-${li}"]`); if (a) a.textContent = money(L.total, d.cur);
        const rt = msgs.querySelector(`[data-crate="${i}-${li}"]`); if (rt) { rt.classList.toggle('border-red-500', !(num(r.rate) > 0)); rt.classList.toggle('ring-2', !(num(r.rate) > 0)); } });
      const total = r2(sub + tax), fx = fxOf(d), t = msgs.querySelector(`[data-ctot="${i}"]`);
      if (t) t.innerHTML = `${money(total, d.cur)}${d.cur === 'CNY' && fx > 0 ? ` <span class="text-xs font-semibold text-slate-500">(${rs(r2(total * fx))})</span>` : ''}`;
      const due = msgs.querySelector(`[data-cdue="${i}"]`); if (due) due.textContent = money(Math.max(0, r2(total - (d.pay === 'part' ? num(d.paid) : 0))), d.cur);
      const chk = checkDraft(d), sb = msgs.querySelector(`[data-csave="${i}"]`), er = msgs.querySelector(`[data-cerr="${i}"]`);
      if (sb) sb.disabled = !!chk.err;
      if (er) { er.textContent = chk.err ? `⚠ ${chk.err}` : ''; er.classList.toggle('hidden', !chk.err); }
    }
    msgs.addEventListener('input', (e) => {
      const t = e.target, key = t.dataset.cqty || t.dataset.crate;
      if (key) { const [i, li] = key.split('-').map(Number); const r = chat[i] && chat[i].d.rows[li]; if (!r) return; if (t.dataset.cqty) r.qty = t.value; else r.rate = t.value; saveChat(); updateCard(i); return; }
      if (t.dataset.cfx !== undefined) { const i = Number(t.dataset.cfx), d = chat[i].d; d.fx = t.value; P.saveFx(t.value); d.rows.forEach((r) => { const it = itemOf(r.itemId); if (it && !(num(r.rate) > 0)) r.rate = defRate(it, d); }); saveChat(); updateCard(i); return; }
      if (t.dataset.cpaid !== undefined) { const i = Number(t.dataset.cpaid); chat[i].d.paid = t.value; saveChat(); updateCard(i); }
    });
    msgs.addEventListener('change', (e) => { if (e.target.dataset.cfx !== undefined) { saveChat(); draw(); } });
    msgs.addEventListener('click', async (e) => {
      const at = (attr) => { const b = e.target.closest(`[${attr}]`); return b ? b : null; };
      let b;
      if ((b = at('data-cprint'))) return printPurchase(b.dataset.cprint, { print: true });
      if ((b = at('data-cundo'))) { const m = chat[Number(b.dataset.cundo)]; if (m) { m.status = 'pending'; saveChat(); draw(); } return; }
      if ((b = at('data-csave'))) return saveCard(Number(b.dataset.csave));
      if ((b = at('data-cno'))) { const m = chat[Number(b.dataset.cno)]; if (m) { m.status = 'cancelled'; push({ from: 'bot', text: 'Theek hai, purchase card cancel kar diya. Galti se hua ho to “↩ Wapas lao” dabaiye.' }); } return; }
      if ((b = at('data-cform'))) return toForm(Number(b.dataset.cform));
      const card = (k) => { const [i, li] = String(k).split('-').map(Number); return { i, li, m: chat[i] }; };
      if ((b = at('data-cdrop'))) { const { i, li, m } = card(b.dataset.cdrop); if (m && m.status === 'pending') { m.d.rows.splice(li, 1); if (!m.d.rows.length) m.d.rows.push(blankRow()); saveChat(); draw(); } return; }
      if ((b = at('data-cpick'))) { const { li, m } = card(b.dataset.cpick); const it = itemOf(b.dataset.iid); if (m && it) { const r = m.d.rows[li]; r.itemId = String(it.id); r.name = it.name; if (!(num(r.rate) > 0)) r.rate = defRate(it, m.d); saveChat(); draw(); } return; }
      if ((b = at('data-cnew'))) {
        const { li, m } = card(b.dataset.cnew); if (!m || !PK.itemTools) return;
        if (PK.itemTools.ask) {   // v58: similar items first, then add
          const r = m.d.rows[li];
          PK.itemTools.ask(r.name, { ctx: 'purchase', rate: r.rate, after: (it) => { if (it) { r.itemId = String(it.id); r.name = it.name; if (!(num(r.rate) > 0)) r.rate = defRate(it, m.d); } saveChat(); draw(); } });
          return;
        }
        const want = String(m.d.rows[li].name || '').trim().toLowerCase();
        const preset = { name: m.d.rows[li].name, stock: 0, hint: 'Opening stock 0 rakhiye — is purchase ki qty save par stock mein jud jayegi.' };
        PK.itemTools.edit(null, (made) => {
          const items = (PK.state.items || []).slice().sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')) || Number(y.id) - Number(x.id));
          const it = made || items.find((x) => x.name.trim().toLowerCase() === want);
          if (it) { const r = m.d.rows[li]; r.itemId = String(it.id); r.name = it.name; if (!(num(r.rate) > 0)) r.rate = defRate(it, m.d); }
          saveChat(); draw();
        }, preset);
        return;
      }
      if ((b = at('data-ccur'))) { const i = Number(b.dataset.ccur), d = chat[i].d; if (d.cur === b.dataset.v) return; d.cur = b.dataset.v; if (d.cur === 'CNY' && !num(d.fx)) d.fx = P.lastFx(); d.rows.forEach((r) => { const it = itemOf(r.itemId); if (it) r.rate = defRate(it, d); }); saveChat(); draw(); return; }
      if ((b = at('data-cmode'))) { const i = Number(b.dataset.cmode); chat[i].d.mode = b.dataset.v; saveChat(); draw(); return; }
      if ((b = at('data-cpay'))) { const i = Number(b.dataset.cpay); chat[i].d.pay = b.dataset.v; saveChat(); draw(); if (b.dataset.v === 'part') setTimeout(() => { const x = msgs.querySelector(`[data-cpaid="${i}"]`); if (x) x.focus(); }, 30); return; }
      if ((b = at('data-csup'))) {
        const i = Number(b.dataset.csup), d = chat[i].d;
        const mm = PK.modal({ title: 'Supplier chuniye', body: `<form class="space-y-3" autocomplete="off"><div class="relative" data-ta-host><input name="s" data-ta="supplier" class="${PK.cls.input}" value="${esc(d.supplier)}" placeholder="Naam likhiye — list aayegi"></div><button class="${PK.cls.btn} w-full bg-wa text-white">OK</button></form>` });
        const f = mm.el.querySelector('form');
        const done = () => { const v = f.elements.s.value.trim(); if (!v) return; const ex = supplierOf(v); d.supplier = ex ? ex.name : v; mm.close(); saveChat(); draw(); };
        f.onsubmit = (ev) => { ev.preventDefault(); done(); }; f.addEventListener('pk-pick', done);
      }
    });

    /* ---- actions ---- */
    async function saveCard(i) {
      const m = chat[i]; if (!m || m.status !== 'pending') return;
      const chk = checkDraft(m.d);
      if (chk.err) { updateCard(i); PK.toast(chk.err, 'warn'); return; }
      m.status = 'saving'; draw();
      try {
        const r = await sendDraft(m.d, chk.data);
        m.status = 'done'; m.pid = r.id; m.result = savedText(r, false);
        push({ from: 'bot', text: 'Stock badh gaya 👍 Agla purchase boliye ya likhiye.' });
        refresh();
      } catch (x) { m.status = 'pending'; saveChat(); draw(); push({ from: 'bot', text: `❌ Save nahi hua: ${x.message || x}` }); }
    }
    function toForm(i) {
      const m = chat[i]; if (!m) return;
      D = { ...blank(), ...JSON.parse(JSON.stringify(m.d)), shop: shop(), editId: null };
      saveDraft(); m.status = 'cancelled'; saveChat();
      P.setAi(false); PK.toast('Card Manual form mein khul gaya — wahan badlaav karke Save kariye'); PK.show('bot');
    }
    let busy = false;
    async function send(textIn) {
      const text = String(textIn ?? inp.value).trim(); if (!text || busy) return;
      inp.value = ''; fit();
      push({ from: 'me', text });
      const pc = pendingCard();
      if (pc >= 0 && /^(haan|haa|ha|han|hanji|yes|ok|okay|save|save karo|theek|thik|pakka|kar do|kardo|done|1)\b[\s.!]*$/i.test(text)) return saveCard(pc);
      if (pc >= 0 && /^(nahi|nahin|na|no|cancel|mat karo|rehne do|2)\b[\s.!]*$/i.test(text)) { chat[pc].status = 'cancelled'; push({ from: 'bot', text: 'Theek hai, purchase card cancel kar diya.' }); return; }
      busy = true;
      const typing = { from: 'bot', kind: 'typing' }; chat.push(typing); draw();
      try {
        const r = await Promise.race([PK.api('ai-chat', { message: text, client_id: shop(), history: [], purpose: 'purchase' }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('AI ne time par jawab nahi diya — dobara bhejiye ya Manual switch use kariye')), 25000))]);
        const calls = Array.isArray(r.calls) ? r.calls : [];
        const call = calls.find((x) => x.name === 'create_purchase');
        chat.splice(chat.indexOf(typing), 1);
        if (!call) { const rep = calls.find((x) => x.name === 'reply'); push({ from: 'bot', text: rep && rep.args && rep.args.text ? rep.args.text : 'Samajh nahi aaya — supplier, maal, qty aur rate boliye.' }); return; }
        if (pc >= 0) chat[pc].status = 'cancelled';           // a new purchase replaces the unsaved card
        const d = draftFromAI(call.args || {}, text);
        push({ from: 'bot', kind: 'card', status: 'pending', d });
      } catch (e) {
        const i0 = chat.indexOf(typing); if (i0 >= 0) chat.splice(i0, 1);
        const off = ['WALLET_EMPTY', 'NO_AI', 'AI_OFF_CLIENT', 'AI_KEY'].includes(e.code) || e.status === 501 || e.status === 402;
        push({ from: 'bot', text: off ? `${e.message}\nTab tak upar switch se Manual par jaakar form bhariye.` : `❌ ${e.message}` });
      } finally { busy = false; }
    }

    /* ---- mic: ● timer · 🗑 · ■ (text box mein) · ➤ (seedha bhejo) ---- */
    const micBtn = box.querySelector('[data-cmic]'), recBox = box.querySelector('[data-crec]');
    let rec = null, chunks = [], stream = null, t0 = 0, tick = null, sendAfter = false, cancelled = false;
    const stopAll = () => { clearInterval(tick); tick = null; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; recBox.classList.add('hidden'); recBox.innerHTML = ''; micBtn.disabled = false; };
    const drawRec = () => {
      const sec = Math.floor((Date.now() - t0) / 1000);
      recBox.classList.remove('hidden');
      recBox.innerHTML = `<div class="flex items-center gap-2 rounded-2xl bg-red-50 border border-red-200 p-2">
        <span class="w-3 h-3 rounded-full bg-red-600 animate-pulse" aria-hidden="true"></span><b class="font-mono text-red-700 min-w-[44px]">${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</b>
        <span class="flex-1 text-sm text-slate-600">Bol rahe hain…</span>
        <button type="button" data-rc="trash" class="w-10 h-10 rounded-full bg-white border border-slate-300" aria-label="Recording delete karo">🗑</button>
        <button type="button" data-rc="stop" class="h-10 px-3 rounded-full bg-white border border-slate-300 font-semibold text-sm" aria-label="Rok kar text box mein likho">■ Likho</button>
        <button type="button" data-rc="send" class="w-10 h-10 rounded-full bg-violet-600 text-white font-bold" aria-label="Rok kar seedha bhejo">➤</button></div>`;
    };
    recBox.addEventListener('click', (e) => {
      const rb = e.target.closest('[data-rc]'); if (!rb || !rec) return;
      cancelled = rb.dataset.rc === 'trash'; sendAfter = rb.dataset.rc === 'send';
      try { rec.stop(); } catch (x) { stopAll(); }
    });
    micBtn.onclick = async () => {
      if (rec) return;
      if (!navigator.mediaDevices || !window.MediaRecorder) return push({ from: 'bot', text: 'Is browser mein mic recording nahi hai — likhkar bhejiye.' });
      if (!envRef.transcribe) return push({ from: 'bot', text: 'Voice abhi tayyar nahi — page dobara kholiye.' });
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e) { return push({ from: 'bot', text: 'Mic ki permission nahi mili — browser settings mein mic allow kariye.' }); }
      chunks = []; cancelled = false; sendAfter = false;
      try { rec = new MediaRecorder(stream); } catch (e) { stopAll(); return push({ from: 'bot', text: 'Mic shuru nahi hua.' }); }
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
      rec.onstop = async () => {
        const took = Date.now() - t0, blob = new Blob(chunks, { type: (rec && rec.mimeType) || 'audio/webm' });
        rec = null; stopAll();
        if (cancelled) { PK.toast('🗑 Recording delete kar di'); return; }
        if (took < 600 || !blob.size) { PK.toast('Recording bahut chhoti thi — dobara boliye', 'warn'); return; }
        const typing = { from: 'bot', kind: 'typing' }; chat.push(typing); draw();
        try {
          const r = await envRef.transcribe(blob, took);
          chat.splice(chat.indexOf(typing), 1); draw();
          const t = String((r && r.text) || '').trim();
          if (!t) { push({ from: 'bot', text: 'Aawaz samajh nahi aayi — dobara boliye.' }); return; }
          if (sendAfter) send(t); else { inp.value = (inp.value.trim() ? `${inp.value.trim()} ` : '') + t; fit(); inp.focus(); }
        } catch (e) { const i0 = chat.indexOf(typing); if (i0 >= 0) chat.splice(i0, 1); push({ from: 'bot', text: `❌ ${e.message || 'Voice nahi chali'}` }); }
      };
      t0 = Date.now(); rec.start(250); micBtn.disabled = true; drawRec(); tick = setInterval(drawRec, 500);
      setTimeout(() => { if (rec && Date.now() - t0 > 119000) { sendAfter = false; try { rec.stop(); } catch (x) { /* ignore */ } } }, 120000);
    };
    chatRedraw = draw;
    stopRecNow = () => { if (rec) { cancelled = true; try { rec.stop(); } catch (e) { /* ignore */ } } stopAll(); };   // (PK.onLeave keeps one handler — the chat's — so not used here)
    draw();
  }
  /** AI result → a new purchase draft (for a chat card) */
  function draftFromAI(a, text) {
    const d = { ...blank(), shop: shop() };
    if (a.supplier_name) {
      const ex = supplierOf(a.supplier_name);
      const best = ex || ((PK.typeahead && PK.typeahead.rank('supplier', a.supplier_name)) || []).find((x) => x.r <= 1);
      d.supplier = ex ? ex.name : best ? best.name : a.supplier_name;
    }
    if (a.supplier_bill_no) d.billNo = a.supplier_bill_no;
    d.cur = 'INR'; d.fx = '';   // v57: ₹ only
    const rows = [];
    for (const l of a.items || []) {
      const name = String(l.item_name || '').trim(); if (!name) continue;
      const exact = (PK.state.items || []).find((i) => i.name.trim().toLowerCase() === name.toLowerCase());
      const best = exact || (((PK.typeahead && PK.typeahead.rank('item', name)) || []).find((x) => x.r <= 1) || null);
      const it = best ? itemOf(best.id) : null;
      const qty = num(l.qty) > 0 ? num(l.qty) : 1;
      let rate = num(l.rate) > 0 ? num(l.rate) : num(l.line_total) > 0 ? r2(num(l.line_total) / qty) : 0;
      if (!(rate > 0) && it) rate = num(defRate(it, d));
      rows.push({ itemId: it ? String(it.id) : '', name: it ? it.name : name, qty: String(qty), rate: rate > 0 ? String(rate) : '' });
    }
    d.rows = rows.length ? rows : [blankRow()];
    if (a.payment_mode === 'paid') d.pay = 'paid';
    else if (a.payment_mode === 'unpaid') d.pay = 'unpaid';
    else if (a.payment_mode === 'partial') { d.pay = 'part'; d.paid = num(a.amount_paid) > 0 ? String(num(a.amount_paid)) : ''; }
    else d.pay = 'unpaid';
    d.mode = a.pay_method || 'cash';
    d.message = text.slice(0, 480);
    return d;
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
          <label class="block sm:col-span-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Supplier mobile <span class="font-normal text-slate-400">(optional)</span></span>
            <input data-f="sphone" inputmode="numeric" maxlength="16" autocomplete="off" class="${PK.cls.input}" value="${esc(D.sphone || '')}" placeholder="mobile"></label>
          <label class="block sm:col-span-9"><span class="block text-sm font-semibold text-slate-600 mb-1">Supplier ka address <span class="font-normal text-slate-400">(optional)</span></span>
            <input data-f="saddr" maxlength="200" autocomplete="off" class="${PK.cls.input}" value="${esc(D.saddr || '')}" placeholder="Shop / market, shahar"></label>
        </div>
        <div class="flex flex-wrap items-end gap-3">
          ${G ? `<label class="flex items-center gap-2 h-12 text-sm font-semibold text-slate-700"><input data-f="gst" type="checkbox" class="w-5 h-5" ${D.gst !== false ? 'checked' : ''}> GST lagao (input credit)</label>` : ''}
        </div>
        <div>
          <div class="hidden sm:flex items-end gap-2 pb-1 border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-500">
            <span class="w-6">#</span><span class="flex-1">Item</span><span class="w-24">Qty</span><span class="w-28">Rate ${sym(D.cur)}</span>${gstOn() ? '<span class="w-12">GST</span>' : ''}<span class="w-28 text-right">Amount</span><span class="w-9"></span></div>
          <div data-prows></div>
        </div>
        <button type="button" data-pb="addrow" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark border border-blue-200">+ Aur item (Enter)</button>
        <label class="flex items-center gap-2 text-sm text-slate-600"><input data-f="cost" type="checkbox" class="w-4 h-4" ${D.cost !== false ? 'checked' : ''}> Items ka kharid rate (₹) is bill se update karo</label>
        ${EDIT ? `<p class="text-sm text-slate-600 bg-slate-50 rounded-xl p-2">Payment: ${D.editPaid > 0 ? `<b>${money(D.editPaid, D.cur)}</b> diye ja chuke hain — total isse kam nahi ho sakta. Galat payment? Bill “Dekho” kholkar payment ke saamne “Hatao” dabaiye.` : 'abhi kuch nahi diya.'} Aur payment list mein “Pay” se.</p>` : `
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">Payment</span>
            <select data-f="pay" class="${PK.cls.input} ${D.pay ? '' : 'border-amber-400'}"><option value="">— Payment chuniye —</option><option value="paid">Poora diya</option><option value="unpaid">Sab baaki (udhaar)</option><option value="part">Kuch diya</option></select></label>
          <label class="block ${D.pay === 'part' ? '' : 'hidden'}" data-partbox><span class="block text-sm font-semibold text-slate-600 mb-1">Kitna diya ${sym(D.cur)}</span><input data-f="paid" type="number" min="0" step="any" inputmode="decimal" class="${PK.cls.input}" value="${esc(D.paid)}"></label>
          <label class="block ${D.pay === 'unpaid' || !D.pay ? 'hidden' : ''}" data-modebox><span class="block text-sm font-semibold text-slate-600 mb-1">Mode</span><select data-f="mode" class="${PK.cls.input}"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select></label>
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
    /* v65: supplier mobile + address — filled from the list, saved on the supplier with the bill */
    const fillSup = (force) => {
      const s2 = supplierOf(D.supplier);
      if (!s2) { if (force || D.sfill) { D.sphone = ''; D.saddr = ''; D.sfill = ''; } }
      else { const auto = force || D.sfill; if (auto || !String(D.sphone || '').trim()) D.sphone = s2.phone || ''; if (auto || !String(D.saddr || '').trim()) D.saddr = s2.address || ''; D.sfill = String(s2.id); }
      const a = F('sphone'), b = F('saddr');
      if (a && document.activeElement !== a) a.value = D.sphone || '';
      if (b && document.activeElement !== b) b.value = D.saddr || '';
    };
    if (F('pay')) F('pay').value = D.pay;
    if (F('mode')) F('mode').value = D.mode || 'cash';
    const showErr = (t) => { err.textContent = t || ''; err.classList.toggle('hidden', !t); };

    const drawRows = () => {
      const GS = gstOn();
      body.innerHTML = D.rows.map((r, i) => {
        const L = lineCalc(r);
        return `<div class="flex flex-wrap sm:flex-nowrap items-start gap-x-2 gap-y-1.5 py-2 border-b border-slate-100" data-r="${i}">
          <span class="order-1 w-6 pt-2.5 text-sm text-slate-400 font-semibold">${i + 1}</span>
          <div class="order-1 flex-1 min-w-0"><div class="relative" data-ta-host><input data-rf="name" data-ta="item" data-ta-new enterkeyhint="next" class="w-full h-10 px-2 rounded-lg border ${r.name && !L.it ? 'border-amber-400 bg-amber-50' : 'border-slate-300 bg-white'}" placeholder="Item search kariye" value="${esc(r.name)}" aria-label="Item ${i + 1}"></div>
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
      if (left) left.textContent = !D.pay && !D.editId ? 'Supplier ko kitna diya? Payment chuniye' : D.pay === 'part' ? `Baaki dena: ${money(Math.max(0, r2(total - num(D.paid))), D.cur)}` : D.pay === 'unpaid' ? `Poora ${money(total, D.cur)} baaki` : '';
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
    /* v58: typed name not in the list → "Naya item?" (similar items to pick / edit, or add it) */
    const askNew = (i) => {
      const r = D.rows[i]; if (!r || !PK.itemTools || !PK.itemTools.ask) return false;
      PK.itemTools.ask(r.name, { ctx: 'purchase', rate: r.rate, after: (it) => { if (it) { setItem(i, it); focusRow(i, 'qty'); } else drawRows(); } });
      return true;
    };

    f.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.f && t.type !== 'checkbox') { D[t.dataset.f] = t.value; if (t.dataset.f === 'sphone' || t.dataset.f === 'saddr') D.sfill = ''; if (t.dataset.f === 'supplier') fillSup(false); saveDraft(); if (t.dataset.f === 'fx') P.saveFx(t.value); drawSum(); return; }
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
      if (t.dataset.f === 'pay') { saveDraft(); el.querySelector('[data-partbox]').classList.toggle('hidden', t.value !== 'part'); el.querySelector('[data-modebox]').classList.toggle('hidden', t.value === 'unpaid' || !t.value); t.classList.toggle('border-amber-400', !t.value); drawSum(); if (t.value === 'part') setTimeout(() => F('paid').focus(), 30); }
      if (t.dataset.f === 'fx') { D.rows.forEach((r) => { const it = itemOf(r.itemId); if (it && !(num(r.rate) > 0)) r.rate = defRate(it); }); saveDraft(); drawForm(); }
      if ((t.dataset.rf === 'qty' || t.dataset.rf === 'rate') && t.closest('[data-r]')) updateRow(t.closest('[data-r]'));
    });
    f.addEventListener('pk-new', (e) => {   // v57: “+ Naya item: <typed>” → add-item form (opening stock 0 — this purchase adds it)
      const tr = e.target.closest('[data-r]'); if (!tr || (e.detail || {}).kind !== 'item' || !PK.itemTools) return;
      const i = Number(tr.dataset.r); D.rows[i].name = e.detail.name || D.rows[i].name;
      askNew(i);
    });
    f.addEventListener('pk-pick', (e) => {
      const t = e.target, det = e.detail || {};
      if (det.kind === 'supplier') { D.supplier = det.name; fillSup(true); saveDraft(); drawSum(); setTimeout(() => { const x = F('billNo'); if (x) x.focus(); }, 10); return; }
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
      if (t.dataset.f === 'sphone') return F('saddr').focus();
      if (t.dataset.f === 'saddr') return focusRow(0, 'name');
      if (t.dataset.f === 'billNo' || t.dataset.f === 'date' || t.dataset.f === 'fx' || t.dataset.f === 'paid' || t.dataset.f === 'note') return focusRow(0, 'name');
      const tr = t.closest('[data-r]'); if (!tr) return;
      const i = Number(tr.dataset.r);
      if (t.dataset.rf === 'name') {
        if (!String(D.rows[i].name).trim() && D.rows.some((r) => r.itemId)) { if (D.rows.length > 1 && !D.rows[i].itemId) { D.rows.splice(i, 1); saveDraft(); drawRows(); } return submit(false); }
        if (resolveItem(i)) return focusRow(i, 'qty');
        if (askNew(i)) return;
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
    if (el._pkOff) el._pkOff.abort();   // v57: one click handler per box — a redraw used to add another (2–3 popups opened at once)
    el._pkOff = new AbortController();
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
        const iBlank = D.rows.findIndex((r) => !r.itemId && String(r.name).trim());
        if (iBlank >= 0 && askNew(iBlank)) return;   // v58: the typed name → "Naya item?" popup
        PK.itemTools.edit(null, (made) => {
          if (made) { const j = iBlank >= 0 ? iBlank : D.rows.findIndex((r) => !r.itemId && !String(r.name).trim()); if (j >= 0) { setItem(j, made); return; } D.rows.push(blankRow()); setItem(D.rows.length - 1, made); return; }
          const last = (PK.state.items || []).slice().sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')) || Number(y.id) - Number(x.id))[0];
          const i = D.rows.findIndex((r) => !r.itemId && String(r.name).trim());
          if (last && i >= 0 && String(D.rows[i].name).trim().toLowerCase() === last.name.trim().toLowerCase()) setItem(i, last);
          else if (last) { const j = D.rows.findIndex((r) => !r.itemId && !String(r.name).trim()); if (j >= 0) setItem(j, last); else { D.rows.push(blankRow()); setItem(D.rows.length - 1, last); } }
          else drawRows();
        }, { name: iBlank >= 0 ? D.rows[iBlank].name : '', stock: 0, hint: 'Opening stock 0 rakhiye — is purchase ki qty save par stock mein jud jayegi.' });
      }
      else if (a === 'go-stock') PK.show('stock');
    }, { signal: el._pkOff.signal });
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });

    let busy = false;
    async function submit(print) {
      if (busy) return;
      showErr('');
      D.rows.forEach((r, i) => resolveItem(i));
      const chk = checkDraft(D);
      if (chk.err && chk.field === 'item') { const j = D.rows.findIndex((r) => !r.itemId && String(r.name).trim()); if (j >= 0 && askNew(j)) { showErr(chk.err); return; } }
      if (chk.err) { showErr(chk.err); const fx = chk.field === 'item' || chk.field === 'qty' || chk.field === 'rate' ? null : F(chk.field); if (fx) fx.focus(); else if (chk.field === 'item') focusRow(0, 'name'); return; }
      const data = chk.data;
      const sPhone = String(D.sphone || '').replace(/[^\d+]/g, '').slice(0, 16), sAddr = String(D.saddr || '').replace(/\s+/g, ' ').trim().slice(0, 200), sName = String(D.supplier || '').trim();   // v65
      if (sPhone && sPhone.replace(/\D/g, '').length < 10) { showErr('Supplier mobile poora likhiye (ya khali chhodiye)'); F('sphone').focus(); return; }
      busy = true;
      const sb = el.querySelector('[data-psave]'); sb.disabled = true; sb.textContent = 'Save ho raha hai…';
      try {
        const r = await sendDraft(D, data);
        PK.toast(savedText(r, !!D.editId));
        if (sPhone || sAddr) {
          try {
            await P.loadSuppliers();
            const s2 = supplierOf(r.supplier_name || sName), patch = {};
            if (s2 && sPhone && sPhone !== String(s2.phone || '')) patch.phone = sPhone;
            if (s2 && sAddr && sAddr !== String(s2.address || '').trim()) patch.address = sAddr;
            if (s2 && Object.keys(patch).length) { await PK.db.run(PK.sb.from('suppliers').update(patch).eq('id', s2.id).select('id')); Object.assign(s2, patch); }
          } catch (x) { PK.toast('Purchase save hua, par supplier ka mobile / address save nahi hua', 'warn'); }
        }
        D = { ...blank(), shop: shop() }; clearDraft();
        drawForm();
        await refresh();
        if (print && r.id) printPurchase(r.id, { print: true });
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
        <td class="${PK.cls.td} whitespace-nowrap"><button type="button" data-pview="${p.id}" class="font-mono text-xs font-semibold text-wa-dark underline">${esc(p.ref_no)}</button><div class="text-xs text-slate-500">${esc(PK.u.fmtDate(p.purchase_date))}</div>${p.supplier_bill_no ? `<div class="text-[11px] text-slate-500">Bill ${esc(p.supplier_bill_no)}</div>` : ''}</td>
        <td class="${PK.cls.td} font-semibold">${esc(p.supplier_name)}</td>
        <td class="${PK.cls.td} text-slate-600">${lines.map((l) => `${esc(nf(l.qty))}${l.unit ? ' ' + esc(l.unit) : ''} × ${esc(l.item_name)}`).join('<br>')}</td>
        <td class="${PK.cls.td} text-right font-bold whitespace-nowrap">${money(p.total, p.currency)}${p.currency === 'CNY' ? `<div class="text-[11px] font-semibold text-slate-500">${rs(p.total_inr)} @ ${nf(p.fx_rate)}</div>` : ''}</td>
        <td class="${PK.cls.td}">${PK.badge(tone, label)}</td>
        <td class="${PK.cls.td} text-xs whitespace-nowrap">${esc(p.created_by_name || '—')}</td>
        <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5">
          ${p.payment_status !== 'paid' ? `<button type="button" data-ppay="${p.id}" class="${PK.cls.btnSm} bg-emerald-50 text-emerald-700 hover:bg-emerald-100">Pay</button>` : ''}
          <button type="button" data-pview="${p.id}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Dekho</button>
          <button type="button" data-pprint="${p.id}" class="${PK.cls.btnSm} bg-blue-50 text-wa-dark hover:bg-blue-100">Print</button>
          ${canE ? `<button type="button" data-pedit="${p.id}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>` : ''}
          ${canD ? `<button type="button" data-pdel="${p.id}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>` : ''}</div></td></tr>`; }).join('')}</tbody></table>`;
    const byId = (id) => list.find((p) => String(p.id) === String(id));
    box.querySelectorAll('[data-ppay]').forEach((b) => (b.onclick = () => payForm(null, byId(b.dataset.ppay))));
    box.querySelectorAll('[data-pprint]').forEach((b) => (b.onclick = () => printPurchase(b.dataset.pprint, { print: true })));
    box.querySelectorAll('[data-pview]').forEach((b) => (b.onclick = () => printPurchase(b.dataset.pview)));
    box.querySelectorAll('[data-pedit]').forEach((b) => (b.onclick = () => startEdit(byId(b.dataset.pedit))));
    box.querySelectorAll('[data-pdel]').forEach((b) => (b.onclick = () => removePurchase(byId(b.dataset.pdel))));
  }
  async function startEdit(p) {
    if (!p) return;
    const formDirty = !!(D && !D.editId && (String(D.supplier).trim() || D.rows.some((r) => r.itemId || String(r.name).trim())));
    if (formDirty && !(await PK.confirm({ title: 'Form mein likha hat jayega', html: 'Abhi ke form mein likha sab hat kar ye purchase edit ke liye khulega.', okLabel: 'Theek hai', danger: false }))) return;
    const gst = (p.purchase_lines || []).some((l) => num(l.gst_amount) > 0) || !gstShop();
    D = { ...blank(), shop: shop(), editId: String(p.id), editRef: p.ref_no, editPaid: num(p.paid), supplier: p.supplier_name, billNo: p.supplier_bill_no || '', date: PK.u.dayKey(p.purchase_date),
      cur: p.currency, fx: p.currency === 'CNY' ? String(num(p.fx_rate)) : P.lastFx(), gst: p.currency === 'INR' ? gst : true, cost: true, note: p.note || '', message: p.message || '',
      rows: (p.purchase_lines || []).sort((a, b) => Number(a.id) - Number(b.id)).map((l) => { const it = (PK.state.items || []).find((i) => String(i.id) === String(l.item_ref)) || (PK.state.items || []).find((i) => i.name === l.item_name); return { itemId: it ? String(it.id) : '', name: it ? it.name : l.item_name, qty: String(num(l.qty)), rate: String(num(l.rate)) }; }) };
    if (!D.rows.length) D.rows = [blankRow()];
    saveDraft();
    if (P.aiOn() || !host.querySelector('[data-pform]')) { P.setAi(false); PK.toast(`${p.ref_no} edit ke liye Manual form khula`); await PK.show('bot'); }
    else drawForm();
    const f = host && host.querySelector('[data-pform]'); if (f && f.scrollIntoView) f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function removePurchase(p) {
    if (!p) return;
    const ok = await PK.confirm({ title: `Purchase ${p.ref_no} delete karein?`, okLabel: 'Haan, delete karo',
      html: `<b>${esc(p.supplier_name)}</b> · ${money(p.total, p.currency)}<br>Is bill ka maal stock se wapas ghat jayega, supplier ka baaki kam hoga aur is bill ke payments hat jayenge.` });
    if (!ok) return;
    const { error } = await PK.sb.rpc('pk_delete_purchase', { p_client: shop(), p_id: Number(p.id) });
    if (error) { PK.toast(error.message, 'error'); return; }
    if (D && String(D.editId) === String(p.id)) { D = { ...blank(), shop: shop() }; clearDraft(); if (host && host.querySelector('[data-pform]')) drawForm(); }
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
          ${p ? `<input type="hidden" name="cur" value="${esc(p.currency)}">` : !sups.some((x) => num(x.due_cny) > 0) ? '<input type="hidden" name="cur" value="INR">' : `<label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Currency</span><select name="cur" class="${PK.cls.input}"><option value="INR">₹ Rupaye</option><option value="CNY">¥ Yuan</option></select></label>`}
          <label class="block ${p ? 'col-span-2' : ''}"><span class="block text-sm font-semibold text-slate-600 mb-1">Amount <span data-csym>${p ? sym(p.currency) : '₹'}</span></span><input name="amt" type="number" min="0" step="any" inputmode="decimal" required class="${PK.cls.input}" placeholder="${p ? esc(String(billDue)) : ''}"></label>
        </div>
        <div class="flex flex-wrap gap-2 items-center">
          <button type="button" data-fill class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hidden"></button>
          <select name="mode" class="h-9 rounded-lg border border-slate-300 px-2 text-sm bg-white"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="other">Other</option></select>
          <input name="note" maxlength="200" class="flex-1 min-w-[140px] h-9 rounded-lg border border-slate-300 px-2 text-sm" placeholder="Note (optional)">
        </div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Date <span class="font-normal text-slate-400">(kis din diya)</span></span><input name="pdate" type="date" required class="${PK.cls.input}" value="${PK.u.today()}" max="${PK.u.today()}"></label>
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
      const day = f.elements.pdate.value || PK.u.today();   // v64: paid on an earlier day
      if (day > PK.u.today()) { err.textContent = 'Aage ki date nahi chalegi'; err.classList.remove('hidden'); btn.disabled = false; return; }
      const args = { p_client: shop(), p_supplier: p ? p.supplier_name : s.name, p_amount: amt, p_currency: cur(), p_mode: f.elements.mode.value, p_note: f.elements.note.value.trim() || null, p_purchase: p ? Number(p.id) : null };
      const { data, error } = day === PK.u.today() ? await PK.sb.rpc('pk_pay_supplier', args) : await PK.sb.rpc('pk_pay_supplier_on', { ...args, p_date: day });
      if (error) { err.textContent = /pk_pay_supplier_on|schema cache|could not find/i.test(error.message) ? 'Purani date ka payment abhi nahi ho sakta (database update v28 baaki) — aaj ki date rakhiye' : error.message; err.classList.remove('hidden'); btn.disabled = false; return; }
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
      const CNYD = (PK.state.suppliers || []).some((x) => num(x.due_cny) > 0);   // old ¥ dues only
      const all = (PK.state.suppliers || []).filter((s) => !q || `${s.name} ${s.phone || ''} ${s.country || ''}`.toLowerCase().includes(q));
      const box = m.el.querySelector('[data-slist]');
      if (!all.length) { box.innerHTML = '<div class="py-8 text-center text-slate-500">Koi supplier nahi — purchase bill save karte hi supplier apne aap ban jata hai.</div>'; return; }
      box.innerHTML = `<table class="w-full"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Supplier</th><th class="${PK.cls.th}">Phone</th><th class="${PK.cls.th} text-right">Dena ₹</th>${CNYD ? `<th class="${PK.cls.th} text-right">Dena ¥</th>` : ''}<th></th></tr></thead>
        <tbody>${all.map((s) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} font-semibold">${esc(s.name)}${s.country ? `<div class="text-xs text-slate-500">${esc(s.country)}</div>` : ''}</td><td class="${PK.cls.td}">${esc(s.phone || '—')}</td>
          <td class="${PK.cls.td} text-right font-semibold ${num(s.due_inr) > 0 ? 'text-red-700' : 'text-slate-400'}">${rs(s.due_inr)}</td>${CNYD ? `<td class="${PK.cls.td} text-right font-semibold ${num(s.due_cny) > 0 ? 'text-red-700' : 'text-slate-400'}">${yen(s.due_cny)}</td>` : ''}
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
          <input type="hidden" name="due_cny" value=""></div>` : ''}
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
  /** v59: opens the full purchase bill (items, payments with mode, who made it) · o.print = open the print dialog too */
  async function printPurchase(id, o = {}) {
    const [{ data, error }, pq] = await Promise.all([PK.sb.from('purchases').select('*, purchase_lines(*)').eq('client_id', shop()).eq('id', Number(id)).maybeSingle(),
      PK.sb.from('supplier_payments').select('id,amount,currency,mode,note,created_at,created_by_name').eq('client_id', shop()).eq('purchase_id', Number(id)).order('created_at')]);
    const pays = (pq && !pq.error && pq.data) || [];
    const canUndo = PK.invoice && PK.invoice.myPerm ? PK.invoice.myPerm('delete') : true;   // v65: owner / admin can remove a wrong payment
    if (error || !data) { PK.toast(error ? error.message : 'Purchase bill nahi mila', 'error'); return; }
    const p = data, c = PK.client() || {}, lines = (p.purchase_lines || []).sort((a, b) => Number(a.id) - Number(b.id));
    const s = (PK.state.suppliers || []).find((x) => String(x.id) === String(p.supplier_id));
    const G = num(p.gst_amount) > 0, [tone, label] = stateOf(p);
    const share = `*${c.business_name || ''}* — Purchase ${p.ref_no}\nDate: ${PK.u.fmtDate(p.purchase_date)}\nSupplier: ${p.supplier_name}${p.supplier_bill_no ? ` (bill ${p.supplier_bill_no})` : ''}\n\n${lines.map((l) => `• ${nf(l.qty)}${l.unit ? ' ' + l.unit : ''} × ${l.item_name} @ ${money(l.rate, p.currency)} = ${money(l.total, p.currency)}`).join('\n')}\n\n*Total: ${money(p.total, p.currency)}*${p.currency === 'CNY' ? ` (= ${rs(p.total_inr)} @ ₹${nf(p.fx_rate)})` : ''}${num(p.paid) > 0 ? `\nDiya: ${money(p.paid, p.currency)}` : ''}${p.payment_status !== 'paid' ? `\nBaaki: ${money(Math.max(0, r2(num(p.total) - num(p.paid))), p.currency)}` : ''}`;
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
        ${pays.length ? `<div class="mt-3 text-sm"><div class="font-semibold mb-1">Supplier ko payment</div>${pays.map((y) => `<div class="flex justify-between items-center gap-2 border-t border-slate-100 py-1"><span class="flex-1">${esc(PK.u.fmtDate(y.created_at))} · <b>${esc(String(y.mode || 'cash').toUpperCase())}</b>${y.created_by_name ? ` · ${esc(y.created_by_name)}` : ''}${y.note ? ` · <span class="text-slate-500">${esc(y.note)}</span>` : ''}</span><b class="text-emerald-700 whitespace-nowrap">${money(y.amount, y.currency || p.currency)}</b>${canUndo ? `<button type="button" data-unpay="${esc(y.id)}" class="no-print ${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100" title="Galat payment hatao">✕ Hatao</button>` : ''}</div>`).join('')}
          <div class="flex justify-between gap-2 border-t border-slate-300 pt-1 font-semibold"><span>Baaki</span><span class="${num(p.total) - num(p.paid) > 0.004 ? 'text-red-700' : 'text-emerald-700'}">${money(Math.max(0, r2(num(p.total) - num(p.paid))), p.currency)}</span></div></div>` : ''}
      </div>
      <div class="flex flex-wrap gap-2 mt-4 no-print">
        <button type="button" data-print class="${PK.cls.btn} bg-ink text-white hover:bg-slate-700">Print</button>
        ${PK.share ? PK.share.buttons('pbill') : `<button type="button" data-share class="${PK.cls.btn} bg-emerald-600 text-white hover:bg-emerald-700">Share / WhatsApp</button>`}
      </div>` });
    m.el.querySelector('[data-print]').onclick = () => window.print();
    if (PK.share) PK.share.bind(m.el, 'pbill', { text: () => share, phone: s && s.phone,
      pdf: () => ({ title: `Purchase Bill ${p.ref_no}`, subtitle: `Supplier: ${p.supplier_name}${p.supplier_bill_no ? ` · Supplier bill ${p.supplier_bill_no}` : ''}`,
        lines: [`Date: ${PK.u.fmtDate(p.purchase_date)}`, `${label}${num(p.paid) > 0 ? ` · Diya ${money(p.paid, p.currency)}` : ''}${p.created_by_name ? ` · Entry: ${p.created_by_name}` : ''}`],
        head: ['#', 'Item', 'Qty', 'Rate', ...(G ? ['GST'] : []), 'Amount'],
        body: lines.map((l, i) => [String(i + 1), l.item_name, `${nf(l.qty)}${l.unit ? ' ' + l.unit : ''}`, money(l.rate, p.currency), ...(G ? [`${nf(l.gst_percent)}% · ${money(l.gst_amount, p.currency)}`] : []), money(l.total, p.currency)]),
        foot: ['', 'Total', '', '', ...(G ? [money(p.gst_amount, p.currency)] : []), money(p.total, p.currency)], right: G ? [2, 3, 4, 5] : [2, 3, 4],
        note: p.note ? `Note: ${p.note}` : '', fileName: `Purchase-${p.ref_no}` }) });
    const shB = m.el.querySelector('[data-share]'); if (shB) shB.onclick = async () => {
      if (navigator.share) { try { await navigator.share({ text: share }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      window.open(`https://wa.me/?text=${encodeURIComponent(share)}`, '_blank', 'noopener');
    };
    m.el.querySelectorAll('[data-unpay]').forEach((b) => (b.onclick = async () => {
      const y = pays.find((x) => String(x.id) === b.dataset.unpay); if (!y) return;
      const ok = await PK.confirm({ title: 'Yeh payment hatana hai?', html: `<b>${esc(money(y.amount, y.currency || p.currency))}</b> (${esc(String(y.mode || 'cash').toUpperCase())}, ${esc(PK.u.fmtDate(y.created_at))}) hat jayega.<br>Bill ${esc(p.ref_no)} ka baaki aur ${esc(p.supplier_name)} ko dena — dono utna badh jayenge.`, okLabel: 'Haan, hatao', danger: true });
      if (!ok) return;
      b.disabled = true;
      const { data, error } = await PK.sb.rpc('pk_undo_supplier_payment', { p_client: shop(), p_id: y.id });
      if (error) { b.disabled = false; PK.toast(/pk_undo_supplier_payment|schema cache|could not find/i.test(error.message) ? 'Payment hatane ka database update (v29) abhi baaki hai' : error.message, 'error'); return; }
      PK.toast(`Payment hata diya · ${data.supplier_name} ko ab dena ${[num(data.due_inr) > 0 ? rs(data.due_inr) : '', num(data.due_cny) > 0 ? yen(data.due_cny) : ''].filter(Boolean).join(' + ') || '₹0'}`);
      m.close();
      if (PK.emit) PK.emit('purchase:saved', { id: p.id });
      try { await refresh(); } catch (x) { /* list redraws on next open */ }
      printPurchase(p.id);
    }));
    if (o.print) setTimeout(() => { try { window.print(); } catch (e) { /* print not available */ } }, 350);
  }
  P.print = (id) => printPurchase(id, { print: true });
  P.view = (id) => printPurchase(id);
})(window.PK);
