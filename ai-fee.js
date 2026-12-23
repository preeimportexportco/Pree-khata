/* =====================================================================
   Pree Khata — ai-fee.js (v11)
   AI Fee: what one AI message costs and who pays what.
   • Super Admin  → Super Admin Panel → "AI Fee" tab: real Gemini cost (Google price list, editable),
                    what clients pay (Gemini charge + service charge + GST, editable per client), earnings.
   • Shop owner   → sidebar "AI Fee": ONLY their own charges, usage and wallet ledger.
                    The Super Admin's Gemini cost is in pk_ai_usage / pk_ai_cost (RLS: Super Admin only).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, num, nf } = PK.u;
  const r2 = (n) => Math.round(num(n) * 100) / 100;
  const rs4 = (n) => `₹${(Math.round(num(n) * 10000) / 10000).toLocaleString('en-IN', { maximumFractionDigits: 4 })}`;
  const rs = (n) => PK.u.rs(r2(n));
  const has = (v) => v !== undefined && v !== null && v !== '';
  const since30 = () => new Date(Date.now() - 30 * 864e5).toISOString();
  const noV11 = (e) => /pk_ai_|ai_gemini_rate|does not exist|schema cache/i.test((e && e.message) || String(e || ''));
  const V11 = `<p class="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2">AI Fee ke liye Supabase → SQL Editor mein <code>supabase/v11-upgrade.sql</code> ek baar chalaiye.</p>`;
  const parts = (c) => PK.plans.aiParts(c);
  /** what the shop pays per spoken reply (same rule as speak.js) */
  const speakParts = (c) => {
    const s = PK.state.speak || {}, rate = c && has(c.speak_rate) ? num(c.speak_rate) : num(s.rate ?? 0.05), gst = num(s.gst ?? 18);
    return { service: rate, gst, total: rate * (1 + gst / 100), on: !!s.enabled && !(c && c.speak_enabled === false) };
  };
  /** one ledger row → { gemini, service, gst } (rows before v11 have no split: all = service) */
  function split(t, c) {
    const amt = -num(t.amount), m = t.meta || {};
    if (t.kind === 'speak') { const g = num((PK.state.speak || {}).gst ?? 18), pre = amt / (1 + g / 100); return { gemini: 0, service: pre, gst: amt - pre, speak: pre }; }
    if (has(m.gemini) || has(m.service)) { const pre = num(m.gemini) + num(m.service); const f = pre > 0 ? Math.min(1, amt / (pre * (1 + num(m.gst) / 100))) : 0; return { gemini: num(m.gemini) * f, service: num(m.service) * f, gst: amt - pre * f }; }
    const g = num(c && has(c.ai_gst) ? c.ai_gst : 18), pre = amt / (1 + g / 100);
    return { gemini: 0, service: pre, gst: amt - pre };
  }
  const kpi = (label, value, hint = '', tone = '') => `<div class="rounded-2xl border border-slate-200 bg-white p-3"><div class="text-xs font-semibold text-slate-500">${label}</div><div class="font-head text-2xl font-extrabold ${tone}">${value}</div>${hint ? `<div class="text-[11px] text-slate-500">${hint}</div>` : ''}</div>`;
  const row = (l, v, strong = false) => `<div class="flex justify-between gap-3 py-1.5 border-b border-slate-100 last:border-0 ${strong ? 'font-bold' : ''}"><span class="${strong ? '' : 'text-slate-600'}">${l}</span><span class="whitespace-nowrap">${v}</span></div>`;

  /* ------------------------------------------------------------------
     Edit one client's rates (Super Admin) — Gemini charge · service charge · GST
     ------------------------------------------------------------------ */
  function rateForm(c, done) {
    const dflt = num((PK.state.aiCharge || {}).gemini);
    const m = PK.modal({ title: `AI Fee – ${c.business_name}`, body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Gemini AI charge ₹ / message <span class="font-normal text-slate-400">(khali = default ₹${esc(dflt)})</span></span>
          <input name="gm" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(has(c.ai_gemini_rate) ? num(c.ai_gemini_rate) : '')}" placeholder="${esc(dflt)}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Service charge ₹ / message <span class="font-normal text-slate-400">(Pree Khata ki fee)</span></span>
          <input name="rate" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(has(c.ai_rate) ? num(c.ai_rate) : 0.10)}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GST %</span>
          <input name="gst" type="number" min="0" max="28" step="0.01" class="${PK.cls.input}" value="${esc(has(c.ai_gst) ? num(c.ai_gst) : 18)}"></label>
        <div class="rounded-xl bg-slate-50 p-3 text-sm" data-prev></div>
        <p class="text-xs text-slate-500">Client ko yahi dikhega: Gemini charge + service charge + GST. Aapka asli Gemini kharcha client ko kabhi nahi dikhta. Sab 0 = is client ke liye AI free.</p>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save rates</button>
      </form>` });
    const f = m.el.querySelector('form');
    const val = () => ({ ai_gemini_rate: f.elements.gm.value === '' ? null : Math.max(0, num(f.elements.gm.value)), ai_rate: Math.max(0, num(f.elements.rate.value)), ai_gst: Math.max(0, num(f.elements.gst.value)) });
    const prev = () => { const p = parts(val()); m.el.querySelector('[data-prev]').innerHTML = `${row('Gemini AI charge', rs4(p.gemini))}${row('Service charge', rs4(p.service))}${row(`GST ${esc(p.gst)}%`, rs4(p.gstAmt))}${row('Client har AI message par dega', rs4(p.total), true)}`; };
    f.addEventListener('input', prev); prev();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const er = m.el.querySelector('[data-err]'); er.classList.add('hidden');
      try {
        const patch = val();
        const rows = await PK.db.run(PK.sb.from('clients').update(patch).eq('id', c.id).select('id'));
        if (!rows.length) throw new Error('Update blocked — check RLS UPDATE policy on clients');
        PK.updateClientLocal(c.id, patch); PK.toast(`${c.business_name}: AI fee save ho gaya`); m.close(); if (done) done();
      } catch (x) { er.textContent = noV11(x) ? 'Pehle supabase/v11-upgrade.sql chalaiye.' : x.message; er.classList.remove('hidden'); }
    };
  }

  /* ------------------------------------------------------------------
     Super Admin → "AI Fee" tab
     ------------------------------------------------------------------ */
  async function admin(box) {
    if (!box || !PK.isAdmin()) return;
    box.innerHTML = '<div class="text-slate-400 py-6 text-center">Loading…</div>';
    const again = () => admin(box);
    const clients = PK.state.clients || [];
    const byId = Object.fromEntries(clients.map((c) => [String(c.id), c]));
    let cost = null, usage = [], tx = [], err = '';
    try {
      const [cR, uR, tR] = await Promise.all([
        PK.sb.from('pk_ai_cost').select('*').eq('id', 1).maybeSingle(),
        PK.db.all(() => PK.sb.from('pk_ai_usage').select('client_id,kind,cost_inr,free').gte('created_at', since30())).then((v) => ({ v }), (e) => ({ e })),
        PK.db.all(() => PK.sb.from('wallet_txns').select('client_id,amount,kind,meta').in('kind', ['ai', 'speak']).gte('created_at', since30())).then((v) => ({ v }), (e) => ({ e })),
      ]);
      if (cR.error) throw cR.error;
      if (uR.e) throw uR.e;
      cost = cR.data || {}; usage = uR.v || []; tx = tR.e ? [] : tR.v || [];
    } catch (e) { err = e.message || String(e); }
    if (err && noV11(err)) { box.innerHTML = V11; return; }
    if (err) { box.innerHTML = `<p class="text-sm text-red-700">${esc(err)}</p>`; return; }

    // money by client (30 days)
    const per = {}; const P = (id) => (per[id] = per[id] || { msgs: 0, spk: 0, gemini: 0, service: 0, speak: 0, gst: 0, paid: 0, cost: 0, calls: 0 });
    const T = { msgs: 0, spk: 0, gemini: 0, service: 0, speak: 0, gst: 0, paid: 0, cost: 0, calls: 0, own: 0, ownCalls: 0, chat: 0 };
    for (const t of tx) {
      const id = String(t.client_id), p = P(id), s = split(t, byId[id]), amt = -num(t.amount);
      if (t.kind === 'speak') { p.spk++; T.spk++; p.speak += s.service; T.speak += s.service; }
      else { p.msgs++; T.msgs++; p.gemini += s.gemini; p.service += s.service; T.gemini += s.gemini; T.service += s.service; }
      p.gst += s.gst; T.gst += s.gst; p.paid += amt; T.paid += amt;
    }
    for (const u of usage) {
      if (u.free) { T.own += num(u.cost_inr); T.ownCalls++; continue; }
      const p = P(String(u.client_id)); p.cost += num(u.cost_inr); p.calls++; T.cost += num(u.cost_inr); T.calls++;
      if (u.kind === 'chat') T.chat++;
    }
    const earn = T.gemini + T.service + T.speak - T.cost;
    const avg = T.calls ? (T.cost + 0) / Math.max(1, T.chat || T.calls) : 0;
    const dflt = num((PK.state.aiCharge || {}).gemini);
    const tdc = PK.cls.td;

    box.innerHTML = `<div class="space-y-4">
      <div class="grid grid-cols-2 lg:grid-cols-3 gap-3">
        ${kpi('Aapka Gemini kharcha', rs(T.cost), `${nf(T.calls)} Gemini calls · 30 din · sirf aap dekhte hain`, 'text-red-700')}
        ${kpi('Clients se mila', rs(T.paid), `${nf(T.msgs)} AI msg · ${nf(T.spk)} spoken · GST ke saath`)}
        ${kpi('Aapki kamai (bina GST)', rs(earn), 'Gemini charge + service + speaking − Gemini kharcha', earn >= 0 ? 'text-emerald-700' : 'text-red-700')}
        ${kpi('Gemini charge (clients se)', rs(T.gemini), '30 din · GST se pehle')}
        ${kpi('Service charge (clients se)', rs(T.service + T.speak), `AI ${rs(T.service)} · Speaking ${rs(T.speak)}`)}
        ${kpi('GST collect', rs(T.gst), `Aapka apna use (free): ${rs(T.own)} · ${nf(T.ownCalls)} calls`)}
      </div>
      <div class="grid lg:grid-cols-2 gap-3">
        <form id="af-cost" class="rounded-2xl border border-red-200 bg-red-50/40 p-3 space-y-2">
          <div><div class="font-bold">🔒 Aapka Gemini kharcha — Google price list</div><div class="text-xs text-slate-500">Sirf Super Admin dekhta hai · har Gemini call ke tokens se asli kharcha nikalta hai · per 1M tokens</div></div>
          <div class="grid grid-cols-2 gap-2">
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">$ input (text)</span><input name="in_usd" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(num(cost.in_usd ?? 0.3))}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">$ input (voice)</span><input name="audio_usd" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(num(cost.audio_usd ?? 1))}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">$ output</span><input name="out_usd" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(num(cost.out_usd ?? 2.5))}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">₹ per $</span><input name="usd_inr" type="number" min="1" step="0.01" class="${PK.cls.input}" value="${esc(num(cost.usd_inr ?? 86))}"></label>
          </div>
          <div class="text-xs text-slate-600">30 din ka average: <b>${rs4(avg)}</b> Gemini kharcha har AI message par (voice → text milakar). gemini-2.5-flash: $0.30 text · $1.00 voice · $2.50 output.</div>
          <button class="${PK.cls.btnSm} bg-ink text-white">Save Gemini price</button>
        </form>
        <form id="af-default" class="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
          <div><div class="font-bold">Client se charge — default</div><div class="text-xs text-slate-500">Client dega: (Gemini AI charge + Service charge) + GST · har client ka apna rate neeche table mein</div></div>
          <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Default Gemini AI charge ₹ / message</span><input name="gm" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(dflt)}"></label>
          <div class="text-xs text-slate-600">Jis client ka apna Gemini charge khali hai, us par yeh lagega. Service charge aur GST har client ke "Edit" mein. Speaking charge: "AI Speaking" section mein.</div>
          <button class="${PK.cls.btnSm} bg-wa text-white">Save default</button>
        </form>
      </div>
      <div class="overflow-x-auto"><table class="w-full text-sm min-w-[860px]"><thead><tr class="border-b border-slate-200">
        <th class="${PK.cls.th}">Business</th><th class="${PK.cls.th} text-right">Gemini charge</th><th class="${PK.cls.th} text-right">Service</th><th class="${PK.cls.th} text-right">GST</th><th class="${PK.cls.th} text-right">Client deta / msg</th>
        <th class="${PK.cls.th} text-right">AI msg (30d)</th><th class="${PK.cls.th} text-right">Client ne diya</th><th class="${PK.cls.th} text-right">🔒 Gemini kharcha</th><th class="${PK.cls.th} text-right">Kamai</th><th></th></tr></thead>
        <tbody>${clients.map((c) => { const p = parts(c), u = per[String(c.id)] || { msgs: 0, paid: 0, cost: 0, gemini: 0, service: 0, speak: 0 }, k = u.gemini + u.service + u.speak - u.cost; return `<tr class="border-b border-slate-100">
          <td class="${tdc}"><div class="flex items-center gap-2">${PK.logoHTML ? PK.logoHTML(c, 28) : ''}<span class="font-semibold">${esc(c.business_name)}</span></div></td>
          <td class="${tdc} text-right whitespace-nowrap">${rs4(p.gemini)}${p.geminiOwn ? '' : '<div class="text-[10px] text-slate-400">default</div>'}</td>
          <td class="${tdc} text-right whitespace-nowrap">${rs4(p.service)}</td>
          <td class="${tdc} text-right">${esc(p.gst)}%</td>
          <td class="${tdc} text-right font-bold whitespace-nowrap">${rs4(p.total)}</td>
          <td class="${tdc} text-right">${nf(u.msgs)}</td>
          <td class="${tdc} text-right whitespace-nowrap">${rs(u.paid)}</td>
          <td class="${tdc} text-right whitespace-nowrap text-red-700">${rs(u.cost)}</td>
          <td class="${tdc} text-right whitespace-nowrap font-semibold ${k >= 0 ? 'text-emerald-700' : 'text-red-700'}">${rs(k)}</td>
          <td class="${tdc} text-right"><button data-afedit="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button></td></tr>`; }).join('')}</tbody></table></div>
      <p class="text-xs text-slate-500">Client ke "AI Fee" page par sirf uske charges dikhte hain (Gemini charge, service charge, GST, usage, ledger) — aapka Gemini kharcha aur kamai nahi.</p>
    </div>`;

    const fc = box.querySelector('#af-cost');
    fc.onsubmit = async (e) => {
      e.preventDefault();
      const patch = { in_usd: Math.max(0, num(fc.elements.in_usd.value)), audio_usd: Math.max(0, num(fc.elements.audio_usd.value)), out_usd: Math.max(0, num(fc.elements.out_usd.value)), usd_inr: Math.max(1, num(fc.elements.usd_inr.value)), updated_at: new Date().toISOString() };
      try { const rows = await PK.db.run(PK.sb.from('pk_ai_cost').update(patch).eq('id', 1).select('id')); if (!rows.length) throw new Error('Save blocked'); PK.toast('Gemini price save ho gaya — naye calls isi se ginenge'); again(); } catch (x) { PK.toast(x.message, 'error'); }
    };
    const fd = box.querySelector('#af-default');
    fd.onsubmit = async (e) => {
      e.preventDefault();
      const v = Math.max(0, num(fd.elements.gm.value));
      try {
        const rows = await PK.db.run(PK.sb.from('app_settings').update({ ai_gemini_rate: v, updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
        if (!rows.length) throw new Error('Save blocked');
        PK.state.aiCharge = { ...(PK.state.aiCharge || {}), gemini: v }; PK.toast(`Default Gemini charge ₹${v} / message`); again();
      } catch (x) { PK.toast(noV11(x) ? 'Pehle supabase/v11-upgrade.sql chalaiye' : x.message, 'error'); }
    };
    box.querySelectorAll('[data-afedit]').forEach((b) => (b.onclick = () => rateForm(clients.find((c) => String(c.id) === b.dataset.afedit), again)));
  }

  /* ------------------------------------------------------------------
     Shop owner (and Super Admin viewing a shop) → sidebar "AI Fee"
     ------------------------------------------------------------------ */
  PK.register('aifee', {
    managersOnly: true,
    async render(root) {
      const c = PK.client();
      if (!c || !PK.canManageStaff()) { root.innerHTML = ''; return; }
      if (PK.loadBrand) await PK.loadBrand();
      const p = parts(c), sp = speakParts(c), bal = num(c.wallet_balance), isAdm = PK.isAdmin();
      let tx = [], txErr = '';
      try { tx = await PK.db.run(PK.sb.from('wallet_txns').select('*').eq('client_id', String(c.id)).order('created_at', { ascending: false }).limit(300)); } catch (e) { txErr = e.message; }
      const s30 = since30(), U = { msgs: 0, spk: 0, gemini: 0, service: 0, speak: 0, gst: 0, paid: 0 };
      for (const t of tx) {
        if (t.created_at < s30 || !['ai', 'speak'].includes(t.kind)) continue;
        const s = split(t, c); U.gst += s.gst; U.paid -= num(t.amount);
        if (t.kind === 'speak') { U.spk++; U.speak += s.service; } else { U.msgs++; U.gemini += s.gemini; U.service += s.service; }
      }
      const kind = (k) => ({ credit: 'Recharge', debit: 'Deduct', adjust: 'Adjust', ai: 'AI message', speak: 'AI Speaking' }[k] || k);
      root.innerHTML = `<div class="space-y-5">
        <div><h1 class="font-head text-3xl font-extrabold leading-none">AI Fee</h1>
          <p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · AI ke charges aapke wallet se katte hain</p></div>
        <div class="grid sm:grid-cols-3 gap-3">
          ${kpi('AI wallet', rs(bal), p.total > 0 ? `~${nf(Math.floor(bal / p.total))} AI message baaki` : 'AI free', bal < p.total * 20 ? 'text-red-600' : 'text-emerald-700')}
          ${kpi('30 din ka AI kharcha', rs(U.paid), `${nf(U.msgs)} AI msg · ${nf(U.spk)} spoken · GST ke saath`)}
          ${kpi('Har AI message', rs4(p.total), 'Gemini charge + service + GST', 'text-amber-700')}
        </div>
        <div class="grid lg:grid-cols-2 gap-3">
          <section class="${PK.cls.card} p-4"><h2 class="font-head text-lg font-bold mb-1">Har AI message (chat ya mic)</h2>
            ${row('Gemini AI charge', rs4(p.gemini))}${row('Service charge', rs4(p.service))}${row(`GST ${esc(p.gst)}%`, rs4(p.gstAmt))}${row('Kul har message', rs4(p.total), true)}
            <p class="text-xs text-slate-500 mt-2">Mic se bolna (voice → text): free. Sirf jo command AI samajhta hai uska charge lagta hai.</p></section>
          <section class="${PK.cls.card} p-4"><h2 class="font-head text-lg font-bold mb-1">AI Speaking (bolkar jawab) ${sp.on ? PK.badge('green', 'ON') : PK.badge('gray', 'OFF')}</h2>
            ${row('Service charge', rs4(sp.service))}${row(`GST ${esc(sp.gst)}%`, rs4(sp.total - sp.service))}${row('Kul har bola gaya jawab', rs4(sp.total), true)}
            <p class="text-xs text-slate-500 mt-2">Chat bar ka 🔊 button band = koi fee nahi. Login greeting free hai.</p></section>
        </div>
        <section class="${PK.cls.card} p-4"><h2 class="font-head text-lg font-bold mb-1">30 din ka hisaab</h2>
          ${row(`Gemini AI charge (${nf(U.msgs)} msg)`, rs(U.gemini))}${row('Service charge (AI)', rs(U.service))}${row(`AI Speaking (${nf(U.spk)} jawab)`, rs(U.speak))}${row('GST', rs(U.gst))}${row('Kul', rs(U.paid), true)}</section>
        ${isAdm ? `<section class="rounded-2xl border border-red-200 bg-red-50/50 p-4" id="af-own"><div class="font-bold">🔒 Sirf Super Admin dekh raha hai</div><div class="text-sm text-slate-600" data-own>Loading…</div>
          <button data-afedit class="${PK.cls.btnSm} bg-white border border-slate-300 mt-2">Edit rates</button></section>` : ''}
        <section class="${PK.cls.card} p-3 sm:p-5 overflow-x-auto"><h2 class="font-head text-lg font-bold mb-2">Wallet ledger</h2>
          ${txErr ? `<p class="text-sm text-red-700">${esc(txErr)}</p>` : tx.length ? `<table class="w-full text-sm min-w-[560px]"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">Type</th><th class="${PK.cls.th}">Note</th><th class="${PK.cls.th} text-right">Amount</th><th class="${PK.cls.th} text-right">Balance</th></tr></thead>
            <tbody>${tx.slice(0, 60).map((t) => `<tr class="border-b border-slate-100"><td class="${PK.cls.td} whitespace-nowrap">${esc(PK.u.fmtDate(t.created_at))}</td><td class="${PK.cls.td}">${esc(kind(t.kind))}</td><td class="${PK.cls.td} text-slate-600 max-w-[260px] truncate">${esc(t.note || '')}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold ${num(t.amount) >= 0 ? 'text-emerald-700' : 'text-slate-800'}">${num(t.amount) >= 0 ? '+' : '−'}${rs4(Math.abs(num(t.amount)))}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${rs(t.balance_after)}</td></tr>`).join('')}</tbody></table>` : '<p class="text-sm text-slate-500">Abhi koi entry nahi.</p>'}
        </section>
        <p class="text-xs text-slate-500">Recharge ya rate ke sawaal: Pree Khata team se sampark kariye.</p>
      </div>`;
      if (isAdm) {
        const ed = root.querySelector('[data-afedit]'); if (ed) ed.onclick = () => rateForm(c, () => PK.show('aifee'));
        const own = root.querySelector('[data-own]');
        try {
          const us = await PK.db.all(() => PK.sb.from('pk_ai_usage').select('cost_inr,free').eq('client_id', String(c.id)).gte('created_at', s30));
          const cost = us.filter((u) => !u.free).reduce((a, u) => a + num(u.cost_inr), 0), k = U.gemini + U.service + U.speak - cost;
          own.innerHTML = `Is shop par aapka asli Gemini kharcha (30 din): <b class="text-red-700">${rs(cost)}</b> · ${nf(us.filter((u) => !u.free).length)} calls · aapki kamai (bina GST): <b class="${k >= 0 ? 'text-emerald-700' : 'text-red-700'}">${rs(k)}</b>`;
        } catch (e) { own.innerHTML = noV11(e) ? 'supabase/v11-upgrade.sql chalaiye.' : esc(e.message); }
      }
    },
  });

  PK.aiFee = { admin, rateForm, parts, split };
})(window.PK);
