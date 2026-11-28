/* =====================================================================
   Pree Khata — whatsapp-bot.js
   WhatsApp Business chat simulator + Live Bills.
   - Hindi/Hinglish parsing (Roman + Devanagari), e.g. "Ramesh ko 10 bori cement 380 ka diya"
   - Real mic via Web Speech API (hi-IN) with automatic demo fallback
   - "1 = Haan" confirm → stock deduction in `items` → INSERT into `bills` → udhaar update in `parties`
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;

  /* ---------------- 1. Devanagari → Roman (best-effort) ---------------- */
  const DEV_NUM = { 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'बारह': 12, 'पंद्रह': 15, 'बीस': 20, 'पच्चीस': 25, 'तीस': 30, 'चालीस': 40, 'पचास': 50, 'सौ': 100 };
  const DEV_WORD = { 'को': 'ko', 'ने': 'ne', 'का': 'ka', 'के': 'ke', 'की': 'ki', 'और': 'aur', 'नकद': 'cash', 'नगद': 'cash', 'कैश': 'cash', 'जमा': 'jama', 'दिया': 'diya', 'दिए': 'diye', 'दिये': 'diye', 'रुपये': 'rupaye', 'रुपए': 'rupaye', 'रेट': 'rate', 'से': 'se', 'हां': 'haan', 'हाँ': 'haan', 'नहीं': 'nahi' };
  const VOW = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऋ': 'ri', 'ऑ': 'o' };
  const MAT = { 'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ृ': 'ri', 'ॉ': 'o', 'ॅ': 'e' };
  const CON = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h' };
  const NUKTA = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f' };

  function translitWord(w) {
    let out = '';
    const ch = [...w];
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (CON[c]) {
        let base = CON[c];
        if (ch[i + 1] === '़') { base = NUKTA[c] || base; i++; }
        const n = ch[i + 1];
        if (MAT[n]) { out += base + MAT[n]; i++; }
        else if (n === '्') { out += base; i++; }
        else if (n === undefined) out += base;
        else out += base + 'a';
      } else if (VOW[c]) out += VOW[c];
      else if (c === 'ं' || c === 'ँ') out += 'n';
      else if (c === 'ः') out += 'h';
      else out += c;
    }
    return out;
  }
  function toRoman(text) {
    const t = String(text).replace(/[०-९]/g, (d) => '०१२३४५६७८९'.indexOf(d));
    return t.split(/(\s+|,)/).map((w) => {
      if (DEV_NUM[w] !== undefined) return String(DEV_NUM[w]);
      if (DEV_WORD[w]) return DEV_WORD[w];
      return /[ऀ-ॿ]/.test(w) ? translitWord(w) : w;
    }).join('');
  }

  /* ---------------- 2. Fuzzy matching ---------------- */
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
    .replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u').replace(/aa/g, 'a').replace(/sh/g, 's').replace(/ph/g, 'f')
    .replace(/w/g, 'v').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/q/g, 'k').replace(/z/g, 'j')
    .replace(/(.)\1+/g, '$1');
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  const similar = (a, b) => {
    if (!a || !b) return false;
    if (a === b) return true;
    const sk = (s) => s.replace(/[aeiouy]/g, '');           // consonant skeleton: paint/pent → pnt
    if (sk(a).length >= 3 && sk(a) === sk(b)) return true;
    const L = Math.min(a.length, b.length);
    if (L >= 6) return lev(a, b) <= 2;
    if (L >= 4) return lev(a, b) <= 1;
    return false;
  };
  const itemWords = (it) => [...new Set(String(it.name).split(/[\s\-/]+/).map(norm))].filter((w) => w.length > 2 && !/\d/.test(w));

  /* ---------------- 3. Parser ---------------- */
  function parse(raw, ctx) {
    const roman = toRoman(raw);
    const t = roman.toLowerCase().replace(/₹/g, ' ₹').replace(/\s+/g, ' ').trim();
    const tokens = t.split(/[\s,]+/).map(norm).filter(Boolean);

    // party
    let party = null, best = 0;
    for (const p of ctx.parties) {
      const parts = String(p.name).split(/\s+/).map(norm).filter(Boolean);
      const hit = parts.filter((pp) => tokens.some((tk) => similar(tk, pp))).length;
      const first = parts[0] && tokens.slice(0, 4).some((tk) => similar(tk, parts[0]));
      const score = hit + (first ? 1 : 0);
      if (score > best) { best = score; party = p; }
    }
    let newPartyName = null;
    if (!party) {
      const m = roman.match(/^\s*([A-Za-z .]+?)\s+(?:ji\s+)?(ko|ne)\s/i);
      if (m) newPartyName = m[1].trim().replace(/\b\w/g, (c) => c.toUpperCase());
    }
    const cash = /\b(cash|nakad|nagad|upi|paid)\b/.test(t);
    const after = t.replace(/^.*?\s(ko|ne)\s/, '');
    const segs = after.split(/\s+aur\s+|\s+and\s+|,|\s\+\s/).map((s) => s.trim()).filter(Boolean);

    const lines = [], unknown = [];
    for (const seg of segs) {
      const segTok = seg.split(/\s+/).map(norm);
      let item = null, score = 0;
      for (const it of ctx.items) {
        const s = itemWords(it).filter((w) => segTok.some((tk) => similar(tk, w))).length;
        if (s > score || (s === score && s > 0 && num(it.stock) > num(item.stock))) { item = it; score = s; }
      }
      const s = seg.replace(/\d+(\.\d+)?\s*(mm|inch|")/g, ' ');
      const nums = [...s.matchAll(/\d+(?:\.\d+)?/g)].map((m) => ({ v: parseFloat(m[0]), i: m.index }));
      if (!item) { if (nums.length) unknown.push(seg); continue; }
      let rate = null, rateIdx = -1;
      const m1 = s.match(/(?:₹|rs\.?|@|rate)\s*(\d+(?:\.\d+)?)/);
      const m2 = s.match(/(\d+(?:\.\d+)?)\s*(?:rs|rupaye|rupay|rupee|rupees|ka|ke|ki|\/-)(?![a-z])/);
      if (m1) { rate = parseFloat(m1[1]); rateIdx = m1.index + m1[0].indexOf(m1[1]); }
      else if (m2) { rate = parseFloat(m2[1]); rateIdx = m2.index; }
      const others = nums.filter((n) => n.i !== rateIdx);
      const qty = others.length ? others[0].v : 1;
      if (rate === null && others.length >= 2) rate = others[1].v;
      if (rate === null) rate = num(item.rate);
      lines.push({ item, qty, rate, gst: num(item.gst_percent) });
    }

    if (!lines.length) {
      const amt = t.match(/\d+(?:\.\d+)?/);
      if (/(jama|payment|bhugtan|paise|paisa|received|mil gaye|mile)/.test(t) && amt) {
        if (!party) return { type: 'error', msg: 'Party nahi mili. Pehle party ka naam sahi likhiye.' };
        return { type: 'payment', party, amount: parseFloat(amt[0]), raw };
      }
      if (unknown.length) return { type: 'error', msg: `"${unknown[0]}" — yeh item is godown ke stock mein nahi mila.` };
      return { type: 'error', msg: 'Samajh nahi aaya. Aise likhiye: "Ramesh ko 10 bori cement 380 ka diya"' };
    }
    if (!party && !newPartyName) return { type: 'error', msg: 'Party ka naam nahi mila. Aise likhiye: "Ramesh ko 10 bori cement diya"' };

    const need = {};
    lines.forEach((l) => (need[l.item.id] = (need[l.item.id] || 0) + l.qty));
    const shortages = ctx.items.filter((it) => need[it.id] > num(it.stock)).map((it) => `${it.name}: sirf ${nf(it.stock)} ${it.unit} bacha hai`);
    return { type: 'sale', party, partyName: party ? party.name : newPartyName, lines, cash, shortages, unknown, raw, roman };
  }

  function calc(lines, gstOn) {
    const out = lines.map((l) => {
      const taxable = r2(l.qty * l.rate);
      const tax = gstOn ? r2((taxable * l.gst) / 100) : 0;
      return { ...l, taxable, tax, amount: r2(taxable + tax) };
    });
    return { lines: out, taxable: r2(out.reduce((s, l) => s + l.taxable, 0)), tax: r2(out.reduce((s, l) => s + l.tax, 0)), total: r2(out.reduce((s, l) => s + l.amount, 0)) };
  }

  /* ---------------- 4. Commit to Supabase ---------------- */
  // Invoice no. (max 16 chars, NIC-safe): <2 initials><YYMMDD>-<4 random>, e.g. SH261128-K3F9
  function newInvoiceNo(c) {
    const ini = String(c.business_name || 'PK').replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase().padEnd(2, 'K');
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const rnd = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
    return `${ini}${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}-${rnd}`;
  }

  async function commitSale(d) {
    const c = PK.client();
    const moved = [];
    const restore = async () => { for (const l of moved) await PK.db.adjust('items', l.item.id, 'stock', l.qty).catch(() => {}); };
    try {
      for (const l of d.calc.lines) { await PK.db.adjust('items', l.item.id, 'stock', -l.qty, { min: 0 }); moved.push(l); }
    } catch (e) { await restore(); throw e; }

    const sale_date = PK.saleDateNow();
    const invoice_no = newInvoiceNo(c);
    const rows = d.calc.lines.map((l) => ({
      client_id: c.id, invoice_no,
      // audit trail — the database trigger re-stamps these from the real login, so they can't be faked
      created_by_user_id: PK.state.session && PK.state.session.user ? PK.state.session.user.id : null, created_by_name: PK.myName(), warehouse_id: l.item.warehouse_id, party_name: d.partyName, item_name: l.item.name,
      qty: l.qty, rate: l.rate, gst_amount: l.tax, total_amount: l.amount, whatsapp_message: d.raw, sale_date,
    }));
    let inserted;
    try { inserted = await PK.db.run(PK.sb.from('bills').insert(rows).select()); }
    catch (e) { await restore(); throw e; }

    try {
      if (d.party && !d.cash) await PK.db.adjust('parties', d.party.id, 'udhaar_balance', d.calc.total);
      if (!d.party) await PK.db.run(PK.sb.from('parties').insert({ client_id: c.id, name: d.partyName, phone: null, udhaar_balance: d.cash ? 0 : d.calc.total }));
    } catch (e) { PK.toast('Bill saved, but udhaar update failed — please fix in Parties', 'warn'); }

    await PK.loadClientData();
    return inserted;
  }
  async function commitPayment(d) {
    const left = await PK.db.adjust('parties', d.party.id, 'udhaar_balance', -d.amount, { min: 0, clamp: true });
    await PK.loadClientData();
    return left;
  }

  /* ---------------- 5. Bill / invoice modal (shared: PK.showBill) ---------------- */
  PK.showBill = (b) => {
    const c = PK.state.clients.find((x) => String(x.id) === String(b.client_id)) || PK.client() || {};
    const total = num(b.total_amount), gst = num(b.gst_amount), taxable = r2(total - gst), q = num(b.qty);
    const gstPct = taxable > 0 ? Math.round((gst / taxable) * 100) : 0;
    const cash = PK.u.isCash(b.whatsapp_message);
    const party = PK.state.parties.find((p) => p.name === b.party_name);
    const share = `*${c.business_name || ''}*\nBill: ${b.invoice_no || PK.u.shortId(b.id)}\nDate: ${PK.u.fmtDate(b.sale_date)}\nParty: ${b.party_name}\n\n${nf(q)} × ${b.item_name} @ ${rs(b.rate)}${gst ? ` + GST ${rs(gst)}` : ''}\n*Total: ${rs(total)}*\n\nDhanyavaad!`;
    const m = PK.modal({
      title: 'Bill / Invoice', wide: true, body: `
      <div class="print-area border border-stone-300 rounded-xl p-4 sm:p-6 text-[15px]">
        <div class="flex flex-wrap justify-between gap-3 border-b-2 border-stone-800 pb-3">
          <div class="flex items-center gap-3">${PK.logoHTML(c, 56)}
            <div><div class="font-head text-2xl font-extrabold leading-tight">${esc(c.business_name)}</div>
            <div class="text-sm text-stone-600">${esc(c.owner_name || '')} · Godown: ${esc(PK.whName(b.warehouse_id))}</div></div>
          </div>
          <div class="text-right">
            <div class="font-head text-lg font-bold uppercase">${gst > 0 ? 'Tax Invoice' : 'Bill / Estimate'}</div>
            <div class="text-sm font-bold">No. ${esc(b.invoice_no || PK.u.shortId(b.id))}</div>
            <div class="text-sm text-stone-600 whitespace-nowrap">${esc(PK.u.fmtDate(b.sale_date))}</div>
          </div>
        </div>
        <div class="py-3 text-sm"><span class="text-stone-500">Bill To:</span> <b>${esc(b.party_name)}</b>${party && party.phone ? ' · ' + esc(party.phone) : ''}</div>
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead><tr class="bg-stone-100"><th class="p-2 text-left">Item</th><th class="p-2 text-right">Qty</th><th class="p-2 text-right">Rate</th><th class="p-2 text-right">Taxable</th><th class="p-2 text-right">GST</th><th class="p-2 text-right">Amount</th></tr></thead>
          <tbody><tr class="border-b border-stone-200"><td class="p-2 font-medium">${esc(b.item_name)}</td><td class="p-2 text-right">${nf(q)}</td><td class="p-2 text-right whitespace-nowrap">${rs(b.rate)}</td><td class="p-2 text-right whitespace-nowrap">${rs(taxable)}</td><td class="p-2 text-right whitespace-nowrap">${gstPct}% · ${rs(gst)}</td><td class="p-2 text-right font-semibold whitespace-nowrap">${rs(total)}</td></tr></tbody>
        </table></div>
        <div class="flex flex-wrap justify-between gap-4 mt-4">
          <div class="text-sm max-w-sm"><div class="text-stone-500">Amount in words</div><div class="font-semibold">${esc(PK.u.inWords(total))}</div>
            <div class="mt-2">${cash ? PK.badge('green', 'PAID – Cash') : PK.badge('red', 'UDHAAR – Payment baaki')}</div>
            ${b.eway_bill_no && b.eway_status !== 'CANCELLED' ? `<div class="mt-2 text-xs">E-Way Bill: <b>${esc(b.eway_bill_no)}</b> · ${esc(b.vehicle_no || '')}${b.eway_mode && b.eway_mode !== 'production' ? ` <span class="text-amber-700">(${esc(b.eway_mode)})</span>` : ''}</div>` : ''}
          </div>
          <div class="text-sm min-w-[220px]">
            <div class="flex justify-between"><span>Taxable value</span><span>${rs(taxable)}</span></div>
            ${gst > 0 ? `<div class="flex justify-between"><span>CGST</span><span>${rs(gst / 2)}</span></div><div class="flex justify-between"><span>SGST</span><span>${rs(gst - r2(gst / 2))}</span></div>` : ''}
            <div class="flex justify-between border-t-2 border-stone-800 mt-1 pt-1 text-lg font-bold"><span>Kul / Total</span><span>${rs(total)}</span></div>
          </div>
        </div>
        <div class="mt-4 text-sm"><span class="text-stone-500">Generated by:</span> <b>${esc(b.created_by_name || 'Unknown (purana bill)')}</b>${b.eway_generated_by ? ` <span class="text-stone-500">· E-Way by</span> <b>${esc(b.eway_generated_by)}</b>` : ''}</div>
        ${b.whatsapp_message ? `<div class="mt-1 text-xs text-stone-500">WhatsApp entry: “${esc(b.whatsapp_message)}”</div>` : ''}
      </div>
      <div class="flex flex-wrap gap-2 mt-4 no-print">
        <button data-print class="${PK.cls.btn} bg-ink text-white hover:bg-stone-700">Print Bill</button>
        ${party && party.phone ? `<a class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" target="_blank" rel="noopener" href="https://wa.me/91${esc(String(party.phone).replace(/\D/g, '').slice(-10))}?text=${encodeURIComponent(share)}">Send on WhatsApp</a>` : ''}
      </div>`,
    });
    m.el.querySelector('[data-print]').onclick = () => window.print();
  };

  /* ---------------- 6. View ---------------- */
  const chats = {};      // chat history per client (kept while the page is open)
  const ui = { warehouse: '', billsFilter: 'today', billsSearch: '' };

  PK.register('bot', {
    async render(root) {
      const c = PK.client();
      if (!c) { root.innerHTML = `<div class="${PK.cls.card} p-6">No client selected. Add a client in the Super Admin Portal first.</div>`; return; }
      const S = PK.state;
      if (!ui.warehouse || !S.warehouses.some((w) => String(w.id) === ui.warehouse)) ui.warehouse = S.warehouses[0] ? String(S.warehouses[0].id) : 'all';
      const key = String(c.id);
      chats[key] = chats[key] || [{ from: 'bot', time: now(), text: `Namaste ${(c.owner_name || '').split(' ')[0] || ''} ji! Sale ka message likhiye ya mic dabakar boliye — main bill bana dunga.` }];

      root.innerHTML = `
      <div class="grid lg:grid-cols-5 gap-5">
        <section class="lg:col-span-2 rounded-2xl overflow-hidden shadow-sm border border-stone-200 bg-white flex flex-col">
          <div class="bg-wa-dark text-white px-4 py-3 flex items-center gap-3">
            ${PK.logoHTML(c, 40)}
            <div class="flex-1"><div class="font-head text-lg font-bold leading-tight">${esc(c.business_name)}</div><div class="text-xs text-emerald-100">WhatsApp Business · Pree Khata Bot</div></div>
            <span class="text-xs font-bold px-2 py-1 rounded-full ${c.gst_enabled ? 'bg-white/20' : 'bg-amber-400 text-ink'}">GST ${c.gst_enabled ? 'ON' : 'OFF'}</span>
          </div>
          <label class="flex items-center gap-2 px-3 py-2 bg-emerald-50 text-sm border-b border-stone-200">Godown / Warehouse:
            <select id="wb-wh" class="h-9 border border-stone-300 rounded-lg px-2 bg-white flex-1">
              ${S.warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}<option value="all">Sab godown / All</option>
            </select>
          </label>
          <div id="wb-msgs" class="chatbg h-[380px] overflow-y-auto p-3 space-y-2"></div>
          <div id="wb-samples" class="border-t border-stone-200 bg-stone-50 px-3 pt-2 pb-1 flex gap-2 overflow-x-auto"></div>
          <div id="wb-listen" class="px-3 pt-2 bg-stone-50 hidden" role="status" aria-live="polite"></div>
          <form id="wb-form" class="flex items-center gap-2 p-3 bg-stone-50">
            <input id="wb-input" autocomplete="off" class="flex-1 h-12 px-4 rounded-full border border-stone-300 text-base bg-white focus:outline-none focus:ring-2 focus:ring-wa" placeholder='Likhiye ya boliye: "Ramesh ko 10 bori cement 380 ka diya"'>
            <button type="button" id="wb-mic" aria-label="Speak in Hindi" class="w-12 h-12 rounded-full grid place-items-center flex-none bg-white border border-stone-300 text-stone-700 hover:bg-stone-100">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>
            </button>
            <button type="submit" aria-label="Send" class="w-12 h-12 rounded-full bg-wa text-white grid place-items-center flex-none hover:bg-wa-dark">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 20.5 21 12 3 3.5l2.5 7L15 12l-9.5 1.5z"/></svg>
            </button>
          </form>
          <p id="wb-note" class="px-4 pb-2 -mt-1 bg-stone-50 text-xs text-amber-700 hidden"></p>
        </section>

        <section class="lg:col-span-3 space-y-4">
          <div id="wb-kpis" class="grid grid-cols-1 sm:grid-cols-3 gap-3"></div>
          <div class="${PK.cls.card} p-3 sm:p-5">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 class="font-head text-xl font-bold">Live Bills <span class="text-xs font-body text-emerald-700 align-middle" id="wb-live"></span></h2>
              <div class="flex gap-2 flex-wrap">
                <input id="wb-bsearch" class="${PK.cls.input} !h-10 max-w-[200px]" placeholder="Search party / item / staff" value="${esc(ui.billsSearch)}">
                <select id="wb-bfilter" class="h-10 border border-stone-300 rounded-lg px-2 bg-white">
                  <option value="today">Aaj / Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
                </select>
              </div>
            </div>
            <div id="wb-bills" class="overflow-x-auto text-sm text-stone-400">Loading…</div>
          </div>
        </section>
      </div>`;

      const $ = (s) => root.querySelector(s);
      $('#wb-wh').value = ui.warehouse;
      $('#wb-wh').onchange = (e) => { ui.warehouse = e.target.value; renderSamples(); };
      $('#wb-bfilter').value = ui.billsFilter;
      $('#wb-bfilter').onchange = (e) => { ui.billsFilter = e.target.value; loadBills(); };
      $('#wb-bsearch').oninput = PK.u.debounce((e) => { ui.billsSearch = e.target.value; drawBills(); }, 200);

      let bills = [];
      const ctx = () => ({
        parties: S.parties,
        items: ui.warehouse === 'all' ? S.items : S.items.filter((i) => String(i.warehouse_id) === ui.warehouse),
      });

      /* KPIs */
      function drawKpis(todaySale) {
        const udhaar = S.parties.reduce((s, p) => s + num(p.udhaar_balance), 0);
        const low = S.items.filter((i) => num(i.stock) < PK.C.LOW_STOCK);
        const card = (label, value, sub, tone) => `<div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-stone-500">${label}</div><div class="font-head font-extrabold leading-none mt-2 whitespace-nowrap ${tone}" style="font-size:clamp(24px,3.4vw,34px)">${value}</div><div class="text-xs text-stone-500 mt-1 truncate">${sub}</div></div>`;
        $('#wb-kpis').innerHTML =
          card('Aaj ki Bikri / Today\'s Sale', rs(todaySale), 'Is client ke aaj ke bills', 'text-emerald-700') +
          card('Kul Udhaar / Pending', rs(udhaar), `${S.parties.filter((p) => num(p.udhaar_balance) > 0).length} parties se lena hai`, 'text-red-700') +
          card('Kam Stock / Low Stock', `${low.length} item`, esc(low.map((i) => i.name).slice(0, 4).join(', ') || 'Sab theek hai'), low.length ? 'text-amber-700' : 'text-emerald-700');
      }

      /* Live bills */
      async function loadBills() {
        const days = ui.billsFilter === 'today' ? 0 : Number(ui.billsFilter) - 1;
        const [gte, lt] = PK.dateBounds(PK.u.addDays(PK.u.today(), -days), PK.u.today());
        bills = await PK.db.all(() => PK.sb.from('bills').select('*').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date', { ascending: false }), 5000);
        let todaySale = bills.filter((b) => PK.u.dayKey(b.sale_date) === PK.u.today()).reduce((s, b) => s + num(b.total_amount), 0);
        if (ui.billsFilter !== 'today') {
          const [g2, l2] = PK.dateBounds(PK.u.today(), PK.u.today());
          const t = await PK.db.run(PK.sb.from('bills').select('total_amount').eq('client_id', c.id).gte('sale_date', g2).lt('sale_date', l2));
          todaySale = t.reduce((s, b) => s + num(b.total_amount), 0);
        }
        drawKpis(todaySale);
        drawBills();
      }
      function drawBills() {
        const q = ui.billsSearch.trim().toLowerCase();
        const rows = bills.filter((b) => !q || `${b.party_name} ${b.item_name} ${b.created_by_name || ''}`.toLowerCase().includes(q));
        const el = $('#wb-bills');
        if (!el) return;
        el.classList.remove('text-stone-400');
        if (!rows.length) { el.innerHTML = '<p class="text-stone-500 py-8 text-center">Koi bill nahi. Chat se pehla bill banaiye.</p>'; return; }
        el.innerHTML = `<table class="w-full"><thead><tr class="border-b border-stone-200">
          <th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">Party</th><th class="${PK.cls.th}">Item</th><th class="${PK.cls.th} text-right">Qty × Rate</th><th class="${PK.cls.th} text-right">GST</th><th class="${PK.cls.th} text-right">Total</th><th class="${PK.cls.th}">Status</th><th class="${PK.cls.th}">Generated by</th><th></th></tr></thead>
          <tbody>${rows.map((b) => `<tr class="border-b border-stone-100 ${num(b.total_amount) > PK.C.EWAY_LIMIT && !b.eway_bill_no ? 'bg-amber-50' : ''}">
            <td class="${PK.cls.td} whitespace-nowrap">${esc(PK.u.fmtDate(b.sale_date))}</td>
            <td class="${PK.cls.td} font-semibold">${esc(b.party_name)}</td>
            <td class="${PK.cls.td}">${esc(b.item_name)} <span class="text-xs text-stone-400">${esc(PK.whName(b.warehouse_id))}</span></td>
            <td class="${PK.cls.td} text-right whitespace-nowrap">${nf(b.qty)} × ${rs(b.rate)}</td>
            <td class="${PK.cls.td} text-right whitespace-nowrap">${rs(b.gst_amount)}</td>
            <td class="${PK.cls.td} text-right font-bold whitespace-nowrap">${rs(b.total_amount)}</td>
            <td class="${PK.cls.td}">${PK.u.isCash(b.whatsapp_message) ? PK.badge('green', 'Cash') : PK.badge('red', 'Udhaar')} ${num(b.total_amount) > PK.C.EWAY_LIMIT ? (b.eway_bill_no ? PK.badge('blue', 'EWB') : PK.badge('amber', 'EWB due')) : ''}</td>
            <td class="${PK.cls.td} text-sm whitespace-nowrap">${esc(b.created_by_name || '—')}</td>
            <td class="${PK.cls.td} text-right"><button data-bill="${esc(b.id)}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200 whitespace-nowrap">View / Print</button></td>
          </tr>`).join('')}</tbody></table>`;
        el.querySelectorAll('[data-bill]').forEach((btn) => (btn.onclick = () => PK.showBill(bills.find((b) => String(b.id) === btn.dataset.bill))));
      }

      /* Chat */
      const msgsEl = $('#wb-msgs');
      function now() { return new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); }
      function push(m) { chats[key].push({ time: now(), ...m }); drawMsgs(); }
      function drawMsgs() {
        msgsEl.innerHTML = chats[key].map((m, idx) => `
          <div class="flex ${m.from === 'me' ? 'justify-end' : 'justify-start'}">
            <div class="max-w-[88%] rounded-xl px-3 py-2 shadow-sm ${m.from === 'me' ? 'bg-wa-bubble rounded-tr-sm' : 'bg-white rounded-tl-sm'}">
              ${m.kind === 'confirm' ? confirmHTML(m, idx) : `<p class="text-[15px] whitespace-pre-wrap">${esc(m.text)}</p>`}
              <div class="text-[11px] text-stone-500 text-right mt-0.5">${esc(m.time)}</div>
            </div>
          </div>`).join('');
        msgsEl.querySelectorAll('[data-yes]').forEach((b) => (b.onclick = () => decide(Number(b.dataset.yes), true)));
        msgsEl.querySelectorAll('[data-no]').forEach((b) => (b.onclick = () => decide(Number(b.dataset.no), false)));
        msgsEl.scrollTop = msgsEl.scrollHeight;
      }
      function confirmHTML(m, idx) {
        const d = m.data;
        let body = '';
        if (d.type === 'payment') {
          body = `<p><b>${esc(d.party.name)}</b> se <b>${rs(d.amount)}</b> jama (payment received). Udhaar: ${rs(d.party.udhaar_balance)} → <b>${rs(Math.max(0, num(d.party.udhaar_balance) - d.amount))}</b>. Confirm?</p>`;
        } else {
          const first = esc(String(d.partyName).split(' ')[0]);
          body = (d.party ? '' : `<p class="text-amber-700 text-sm mb-1">Nayi party: <b>${esc(d.partyName)}</b> (confirm par add hogi)</p>`) +
            d.calc.lines.map((l) => `<p><b>${first}</b> – ${nf(l.qty)} ${esc(l.item.unit)} ${esc(l.item.name)} × ${rs(l.rate)}${d.gstOn ? ` + ${l.gst}% GST` : ''} = <b>${rs(l.amount)}</b> <span class="text-xs text-stone-500">(${esc(PK.whName(l.item.warehouse_id))})</span></p>`).join('') +
            (d.calc.lines.length > 1 ? `<p class="font-bold mt-1">Kul / Total = ${rs(d.calc.total)}</p>` : '') +
            `<p class="text-sm text-stone-600 mt-1">${d.cash ? 'Payment: Cash' : 'Payment: Udhaar mein'}${d.gstOn ? '' : ' · GST OFF'}</p>` +
            (d.roman !== d.raw && /[ऀ-ॿ]/.test(d.raw) ? `<p class="text-xs text-stone-400">Samjha: “${esc(d.roman)}”</p>` : '') +
            (d.unknown.length ? `<p class="text-sm text-amber-700">Chhoda gaya (item nahi mila): ${esc(d.unknown.join(', '))}</p>` : '') +
            (d.shortages.length ? `<p class="text-sm text-red-700 font-semibold mt-1">Stock kam hai — ${esc(d.shortages.join('; '))}</p>` : '') +
            `${d.calc.total > PK.C.EWAY_LIMIT ? '<p class="text-xs text-amber-700 mt-1">₹50,000 se zyada — E-Way Bill lagega.</p>' : ''}<p class="mt-1">Confirm?</p>`;
        }
        const blocked = d.type === 'sale' && d.shortages.length > 0;
        const foot = m.status === 'pending'
          ? `<div class="flex gap-2 mt-2"><button data-yes="${idx}" ${blocked ? 'disabled' : ''} class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">1 = Haan</button><button data-no="${idx}" class="${PK.cls.btn} bg-white border border-stone-300">2 = Nahi</button></div>`
          : m.status === 'saving' ? '<p class="mt-2 text-sm text-stone-500">Saving to Supabase…</p>'
          : `<p class="mt-2 text-sm font-semibold ${m.status === 'done' ? 'text-emerald-700' : 'text-stone-500'}">${m.status === 'done' ? '✓ Confirmed' : m.status === 'failed' ? 'Save failed' : 'Cancelled'}</p>`;
        return `<div class="text-[15px]">${body}${foot}</div>`;
      }
      async function decide(idx, yes) {
        const m = chats[key][idx];
        if (!m || m.status !== 'pending') return;
        if (!yes) { m.status = 'cancelled'; push({ from: 'bot', text: 'Theek hai, entry cancel kar di.' }); return; }
        m.status = 'saving'; drawMsgs();
        try {
          if (m.data.type === 'payment') {
            const left = await commitPayment(m.data);
            m.status = 'done';
            push({ from: 'bot', text: `✅ ${m.data.party.name} se ${rs(m.data.amount)} jama ho gaye. Baaki udhaar: ${rs(left)}` });
          } else {
            const rows = await commitSale(m.data);
            m.status = 'done';
            push({ from: 'bot', text: `✅ Bill save ho gaya (by ${PK.myName()}) — ${rs(m.data.calc.total)}. Stock kam kar diya${m.data.cash ? ', cash mein mark kiya' : `, ${m.data.partyName} ke udhaar mein joda`}.` });
            if (rows && rows[0] && rows.length === 1) PK.showBill(rows[0]);
          }
          await loadBills();
        } catch (e) {
          m.status = 'failed';
          push({ from: 'bot', text: `❌ Save nahi hua: ${e.message || e}` });
        }
      }
      function send(text) {
        text = String(text || '').trim();
        if (!text) return;
        $('#wb-input').value = '';
        push({ from: 'me', text });
        const lt = toRoman(text).toLowerCase().trim();
        const pending = () => { for (let i = chats[key].length - 1; i >= 0; i--) if (chats[key][i].status === 'pending') return i; return -1; };
        if (/^(1|haan|ha|han|yes|ok)$/.test(lt)) { const p = pending(); p >= 0 ? decide(p, true) : push({ from: 'bot', text: 'Koi entry confirm ke liye pending nahi hai.' }); return; }
        if (/^(2|nahi|nahin|na|no|cancel)$/.test(lt)) { const p = pending(); p >= 0 ? decide(p, false) : push({ from: 'bot', text: 'Koi entry pending nahi hai.' }); return; }
        const cx = ctx();
        if (!cx.items.length) { push({ from: 'bot', text: 'Is godown mein koi item nahi hai. "Stock & Warehouses" tab mein item add kariye.' }); return; }
        const res = parse(text, cx);
        if (res.type === 'error') { push({ from: 'bot', text: res.msg }); return; }
        if (res.type === 'sale') { res.gstOn = !!c.gst_enabled; res.calc = calc(res.lines, res.gstOn); }
        push({ from: 'bot', kind: 'confirm', status: 'pending', data: res });
      }
      function samples() {
        const it = ctx().items, p = S.parties;
        if (!it.length) return [];
        const pn = (i) => (p[i % Math.max(p.length, 1)] ? String(p[i % p.length].name).split(' ')[0] : 'Ramesh');
        const out = [`${pn(0)} ko 10 ${it[0].unit} ${it[0].name} ${num(it[0].rate)} ka diya`];
        if (it[1]) out.push(`${pn(1)} ko 2 ${it[1].unit} ${it[1].name}${it[2] ? ` aur 5 ${it[2].unit} ${it[2].name}` : ''} diya`);
        out.push(`${pn(2)} ko 3 ${it[0].unit} ${it[0].name} cash`);
        if (p[0]) out.push(`${pn(0)} ne 2000 jama kiye`);
        return out;
      }
      function renderSamples() {
        $('#wb-samples').innerHTML = samples().map((s) => `<button type="button" class="flex-none text-sm bg-white border border-wa/40 text-wa-dark rounded-full px-3 py-1.5 hover:bg-emerald-50 whitespace-nowrap">${esc(s)}</button>`).join('');
        $('#wb-samples').querySelectorAll('button').forEach((b) => (b.onclick = () => send(b.textContent)));
      }
      $('#wb-form').onsubmit = (e) => { e.preventDefault(); stopVoice(); setNote(''); send($('#wb-input').value); };

      /* Voice: Web Speech API (hi-IN) → demo fallback */
      let mode = 'idle', rec = null, demoT = null, webBlocked = false;
      const micBtn = $('#wb-mic'), listenEl = $('#wb-listen'), inputEl = $('#wb-input');
      function setNote(t) { const n = $('#wb-note'); if (!n) return; n.textContent = t; n.classList.toggle('hidden', !t); }
      function setMode(m) {
        mode = m;
        const on = m !== 'idle';
        micBtn.className = `w-12 h-12 rounded-full grid place-items-center flex-none ${on ? 'bg-red-500 text-white listening' : 'bg-white border border-stone-300 text-stone-700 hover:bg-stone-100'}`;
        micBtn.setAttribute('aria-pressed', String(on));
        listenEl.classList.toggle('hidden', !on);
        listenEl.innerHTML = on ? `<span class="inline-flex items-center gap-2 bg-red-500 text-white text-sm font-semibold rounded-full pl-2 pr-3 py-1"><span class="w-3 h-3 rounded-full bg-white listening"></span>Listening... Boliye...${m === 'demo' ? ' (demo)' : ' <span class="font-normal opacity-90">· rokne ke liye mic dabaiye</span>'}</span>` : '';
      }
      function demo(note) {
        setNote(note); setMode('demo');
        clearTimeout(demoT);
        demoT = setTimeout(() => { setMode('idle'); const s = samples(); inputEl.value = s.length ? s[Math.floor(Math.random() * s.length)] : ''; inputEl.focus(); }, 1400);
      }
      function stopVoice() { if (mode === 'web' && rec) { try { rec.stop(); } catch (e) { setMode('idle'); } } }
      micBtn.onclick = () => {
        if (mode === 'demo') return;
        if (mode === 'web') { stopVoice(); return; }
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return demo('Voice not supported in this browser - using demo voice');
        if (webBlocked) return demo('Mic blocked in preview - using demo voice');
        try { rec = new SR(); rec.lang = 'hi-IN'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1; }
        catch (e) { webBlocked = true; return demo('Mic blocked in preview - using demo voice'); }
        let failed = false;
        rec.onresult = (e) => {
          let fin = '', interim = '';
          for (let i = 0; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) fin += r[0].transcript; else interim += r[0].transcript; }
          inputEl.value = (fin + ' ' + interim).replace(/\s+/g, ' ').trim();
        };
        rec.onerror = (e) => {
          failed = true;
          if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) { webBlocked = true; demo('Mic blocked in preview - using demo voice'); }
          else if (e.error === 'no-speech') { setMode('idle'); setNote('Kuch sunai nahi diya — mic dabakar dobara boliye'); }
          else if (e.error === 'aborted') setMode('idle');
          else { webBlocked = true; demo(`Voice service unavailable (${e.error}) - using demo voice`); }
        };
        rec.onend = () => { if (!failed && mode === 'web') setMode('idle'); };
        setNote(''); inputEl.value = ''; setMode('web');
        try { rec.start(); } catch (e) { webBlocked = true; demo('Mic blocked in preview - using demo voice'); }
      };

      /* Realtime: refresh Live Bills when any device inserts a bill for this client */
      let channel = null;
      try {
        channel = PK.sb.channel('bills-' + key)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'bills', filter: `client_id=eq.${c.id}` }, PK.u.debounce(() => loadBills().catch(() => {}), 400))
          .subscribe((status) => { const l = $('#wb-live'); if (l) l.textContent = status === 'SUBSCRIBED' ? '● live' : ''; });
      } catch (e) { /* realtime optional */ }
      PK.onLeave(() => {
        clearTimeout(demoT);
        try { rec && rec.abort(); } catch (e) {}
        if (channel) PK.sb.removeChannel(channel);
      });

      renderSamples();
      drawMsgs();
      await loadBills();
    },
  });

  // exposed for testing / reuse
  PK.bot = { parse, calc, toRoman };
})(window.PK);
