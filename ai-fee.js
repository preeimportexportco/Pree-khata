/* =====================================================================
   Pree Khata — ai-fee.js (v16 · token-based AI fee)
   Every Gemini call is priced from the EXACT tokens Google reports × the official model price on
   that day (pk_ai_prices). The shop pays: (token cost + service charge) + GST — each part has a
   switch per shop, and chat / voice → text can be charged or free separately.
   • Super Admin  → Super Admin Panel → "AI Fee": call-by-call report (admin cost with full detail,
                    customer charge, margin), client-wise totals, official price list, CSV / JSON.
   • Shop owner   → sidebar "AI Fee": ONLY the amount charged + GST (no tokens, no Gemini cost).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, num, nf } = PK.u;
  const r2 = (n) => Math.round(num(n) * 100) / 100;
  const rs4 = (n) => `₹${(Math.round(num(n) * 10000) / 10000).toLocaleString('en-IN', { maximumFractionDigits: 4 })}`;
  const rs = (n) => PK.u.rs(r2(n));
  const usd = (n) => `$${(Math.round(num(n) * 1e6) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
  const has = (v) => v !== undefined && v !== null && v !== '';
  const daysAgo = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const since30 = () => daysAgo(30);
  const noTbl = (e) => /pk_ai_|ai_charge_|does not exist|schema cache|column/i.test((e && e.message) || String(e || ''));
  const NEED = `<p class="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2">Token-based AI Fee ke liye Supabase → SQL Editor mein <code>supabase/v14-upgrade.sql</code> ek baar chalaiye.</p>`;
  const tm = (v) => { try { return new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  const kpi = (label, value, hint = '', tone = '') => `<div class="rounded-2xl border border-slate-200 bg-white p-3"><div class="text-xs font-semibold text-slate-500">${label}</div><div class="font-head text-2xl font-extrabold ${tone}">${value}</div>${hint ? `<div class="text-[11px] text-slate-500">${hint}</div>` : ''}</div>`;
  const row = (l, v, strong = false) => `<div class="flex justify-between gap-3 py-1.5 border-b border-slate-100 last:border-0 ${strong ? 'font-bold' : ''}"><span class="${strong ? '' : 'text-slate-600'}">${l}</span><span class="whitespace-nowrap">${v}</span></div>`;
  const onOff = (v) => (v ? PK.badge('green', 'ON') : PK.badge('gray', 'OFF'));
  /** the 4 switches of a shop (v14 · missing columns = old defaults) */
  const sw = (c) => ({ chat: !c || c.ai_charge_chat !== false, voice: !!(c && c.ai_charge_voice === true), token: !c || c.ai_token_on !== false, service: !c || c.ai_service_on !== false,
    rate: c && has(c.ai_rate) ? num(c.ai_rate) : 0.10, gst: c && has(c.ai_gst) ? num(c.ai_gst) : 18,
    fixed: !!c && c.ai_price_mode === 'fixed', rateVoice: c && has(c.ai_rate_voice) ? num(c.ai_rate_voice) : 0.35, rateCmd: c && has(c.ai_rate_cmd) ? num(c.ai_rate_cmd) : 0.35 });
  const parts = (c) => PK.plans.aiParts(c);
  /* shop-owner pages: one ledger row → { pre, gst } (what was charged before GST, and the GST) */
  function split(t, c) {
    const amt = -num(t.amount), m = t.meta || {};
    const g = t.kind === 'speak' ? num((PK.state.speak || {}).gst ?? 18) : has(m.gst) ? num(m.gst) : num(c && has(c.ai_gst) ? c.ai_gst : 18);
    const pre = amt / (1 + g / 100);
    return { pre, gst: amt - pre, gemini: has(m.gemini) ? num(m.gemini) : 0, service: has(m.service) ? num(m.service) : pre, speak: t.kind === 'speak' ? pre : 0 };
  }

  /* ------------------------------------------------------------------
     Edit one shop: switches + service charge + GST (Super Admin)
     ------------------------------------------------------------------ */
  function rateForm(c, done) {
    const s = sw(c);
    const tg = (n, label, hint, on) => `<label class="flex items-start gap-3 rounded-xl border border-slate-200 p-2.5 cursor-pointer"><input type="checkbox" name="${n}" class="mt-1 w-5 h-5 accent-emerald-600" ${on ? 'checked' : ''}>
      <span><span class="block font-semibold">${label}</span><span class="block text-xs text-slate-500">${hint}</span></span></label>`;
    const fixedOn = c.ai_price_mode !== undefined ? s.fixed : true;
    const m = PK.modal({ title: `AI Fee – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="grid grid-cols-2 gap-2">
          <label class="flex items-start gap-2 rounded-xl border border-slate-200 p-2.5 cursor-pointer"><input type="radio" name="mode" value="fixed" class="mt-1 w-5 h-5 accent-emerald-600" ${fixedOn ? 'checked' : ''}><span><span class="block font-semibold">Fixed rate</span><span class="block text-xs text-slate-500">Har step ka tay ₹ + GST (AI kitna bhi le)</span></span></label>
          <label class="flex items-start gap-2 rounded-xl border border-slate-200 p-2.5 cursor-pointer"><input type="radio" name="mode" value="cost" class="mt-1 w-5 h-5 accent-emerald-600" ${fixedOn ? '' : 'checked'}><span><span class="block font-semibold">AI cost + service</span><span class="block text-xs text-slate-500">Purana tareeka · har call alag</span></span></label>
        </div>
        <div class="grid sm:grid-cols-2 gap-2">
          ${tg('chat', 'Command ka charge', 'Likha / bola hua kaam samajhna (AI se ya bina AI)', s.chat)}
          ${tg('voice', 'Voice → text ka charge', 'Mic se bola hua likhne par', s.voice)}
          <span data-cost class="contents">${tg('token', 'Gemini token cost', 'Asli tokens × official Google rate', s.token)}
          ${tg('service', 'Service charge', 'Har call par fixed ₹ (neeche)', s.service)}</span>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <label data-fixed class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">₹ / command <span class="font-normal text-slate-400">+ GST</span></span><input name="rate_cmd" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(s.rateCmd)}"></label>
          <label data-fixed class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">₹ / voice → text <span class="font-normal text-slate-400">+ GST</span></span><input name="rate_voice" type="number" min="0" step="0.01" class="${PK.cls.input}" value="${esc(s.rateVoice)}"></label>
          <label data-cost class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Service charge ₹ / call</span><input name="rate" type="number" min="0" step="0.0001" class="${PK.cls.input}" value="${esc(s.rate)}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">GST %</span><input name="gst" type="number" min="0" max="28" step="0.01" class="${PK.cls.input}" value="${esc(s.gst)}"></label>
        </div>
        <div class="rounded-xl bg-slate-50 p-3 text-sm" data-prev></div>
        <p class="text-xs text-slate-500">Client ko sirf charge + GST dikhta hai — tokens, Gemini kharcha aur margin kabhi nahi.</p>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save</button>
      </form>` });
    const f = m.el.querySelector('form');
    const val = () => ({ ai_charge_chat: f.elements.chat.checked, ai_charge_voice: f.elements.voice.checked, ai_token_on: f.elements.token.checked, ai_service_on: f.elements.service.checked,
      ai_rate: Math.max(0, num(f.elements.rate.value)), ai_gst: Math.max(0, num(f.elements.gst.value)),
      ...(c.ai_price_mode !== undefined ? { ai_price_mode: f.elements.mode.value, ai_rate_cmd: Math.max(0, num(f.elements.rate_cmd.value)), ai_rate_voice: Math.max(0, num(f.elements.rate_voice.value)) } : {}) });
    const prev = () => {
      const v = val(), fx = f.elements.mode.value === 'fixed';
      m.el.querySelectorAll('[data-fixed]').forEach((el) => el.classList.toggle('hidden', !fx));
      m.el.querySelectorAll('[data-cost]').forEach((el) => el.classList.toggle('hidden', fx));
      if (fx) {
        const g = 1 + v.ai_gst / 100, cmd = v.ai_charge_chat ? num(f.elements.rate_cmd.value) : 0, vo = v.ai_charge_voice ? num(f.elements.rate_voice.value) : 0;
        m.el.querySelector('[data-prev]').innerHTML = `<div class="text-xs font-semibold text-slate-500 mb-1">Client ko yahi dikhega (har step alag kat-ta hai)</div>
          ${row('Likha command', v.ai_charge_chat ? `${rs4(cmd)} + GST = <b>${rs4(cmd * g)}</b>` : 'Free')}
          ${row('Bola command (voice → text + samajhna)', `${rs4(vo)} + ${rs4(cmd)} + GST = <b>${rs4((vo + cmd) * g)}</b>`)}
          ${row('Bina AI samjha command', v.ai_charge_chat ? `${rs4(cmd)} + GST = <b>${rs4(cmd * g)}</b>` : 'Free')}
          <div class="text-xs text-slate-500 mt-1">Aapki kamai = yeh rate − AI ka asli kharcha (AI Fee → Har call mein har entry ka profit).</div>`;
        return;
      }
      const tok = v.ai_token_on ? 1.29 : 0, sv = v.ai_service_on ? v.ai_rate : 0, pre = tok + sv, tot = pre * (1 + v.ai_gst / 100);
      m.el.querySelector('[data-prev]').innerHTML = `<div class="text-xs font-semibold text-slate-500 mb-1">Udaharan: 10,000 input + 2,000 output tokens · gemini-3.6-flash (≈ ₹1.29)</div>
        ${row('Gemini token cost', v.ai_token_on ? rs4(tok) : 'OFF')}${row('Service charge', v.ai_service_on ? rs4(sv) : 'OFF')}${row(`GST ${esc(v.ai_gst)}%`, rs4(tot - pre))}${row(v.ai_charge_chat ? 'Client dega (is message ka)' : 'AI chat free hai', v.ai_charge_chat ? rs4(tot) : '₹0', true)}`;
    };
    f.addEventListener('input', prev); f.addEventListener('change', prev); prev();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const er = m.el.querySelector('[data-err]'); er.classList.add('hidden');
      try {
        const patch = val();
        const rows = await PK.db.run(PK.sb.from('clients').update(patch).eq('id', c.id).select('id'));
        if (!rows.length) throw new Error('Update blocked — check RLS UPDATE policy on clients');
        PK.updateClientLocal(c.id, patch); PK.toast(`${c.business_name}: AI fee save ho gaya`); m.close(); if (done) done();
      } catch (x) { er.textContent = noTbl(x) ? 'Pehle supabase/v26-upgrade.sql chalaiye.' : x.message; er.classList.remove('hidden'); }
    };
  }

  /* ------------------------------------------------------------------
     Super Admin → "AI Fee" tab
     ------------------------------------------------------------------ */
  const F = { q: '', client: 'all', kind: 'all', charged: 'all', range: '30', from: '', to: '', rows: 50, open: new Set(), tokOpen: new Set(), tab: 'summary' };
  /** admin cost lines of one call (exact tokens × the rate stored with the call) */
  function costLines(u) {
    const ri = num(u.rate_in), ra = num(u.rate_audio), rc = num(u.rate_cache), ro = num(u.rate_out);
    const L = [['Input (text)', num(u.in_tokens), ri], ['Input (audio)', num(u.audio_tokens), ra], ['Cached input', num(u.cached_tokens), rc], ['Output (answer + thinking)', num(u.out_tokens), ro]];
    return L.filter(([, t]) => t > 0).map(([l, t, r]) => ({ l, t, r, usd: (t * r) / 1e6 }));
  }
  const tokensOf = (u) => num(u.in_tokens) + num(u.audio_tokens) + num(u.cached_tokens) + num(u.out_tokens);
  const usdOf = (u) => (has(u.cost_usd) && num(u.cost_usd) > 0 ? num(u.cost_usd) : num(u.cost_inr) / Math.max(1, num(u.usd_inr) || 86));
  const pre = (u) => num(u.charge_token_inr) + num(u.charge_service_inr);
  const margin = (u) => (u.charged ? Math.min(pre(u), num(u.charge_total_inr) / (1 + num(u.charge_gst_pct) / 100)) - num(u.cost_inr) : -num(u.cost_inr));

  async function admin(box) {
    if (!box || !PK.isAdmin()) return;
    box.innerHTML = '<div class="text-slate-400 py-6 text-center">Loading…</div>';
    const again = () => admin(box);
    const clients = PK.state.clients || [];
    const byId = Object.fromEntries(clients.map((c) => [String(c.id), c]));
    const gte = F.range === 'custom' ? (F.from ? new Date(`${F.from}T00:00:00`).toISOString() : daysAgo(3650)) : F.range === 'all' ? daysAgo(3650) : daysAgo(num(F.range) || 30);
    const lt = F.range === 'custom' && F.to ? new Date(`${PK.u.addDays(F.to, 1)}T00:00:00`).toISOString() : new Date(Date.now() + 864e5).toISOString();
    let cost = {}, prices = [], usage = [], err = '';
    try {
      const [cR, pR, uR] = await Promise.all([
        PK.sb.from('pk_ai_cost').select('*').eq('id', 1).maybeSingle(),
        PK.sb.from('pk_ai_prices').select('*').order('model').order('from_date'),
        PK.db.all(() => PK.sb.from('pk_ai_usage').select('*').gte('created_at', gte).lt('created_at', lt).order('created_at', { ascending: false }), 20000).then((v) => ({ v }), (e) => ({ e })),
      ]);
      if (cR.error) throw cR.error;
      if (pR.error) throw pR.error;
      if (uR.e) throw uR.e;
      cost = cR.data || {}; prices = pR.data || []; usage = uR.v || [];
    } catch (e) { err = e.message || String(e); }
    if (err && noTbl(err)) { box.innerHTML = NEED; return; }
    if (err) { box.innerHTML = `<p class="text-sm text-red-700">${esc(err)}</p>`; return; }
    const usdInr = num(cost.usd_inr) || 86;
    const istDay = (v) => new Date(new Date(v).getTime() + 330 * 60000).toISOString().slice(0, 10);
    const priceOn = (model, day) => {
      const m = String(model || '').toLowerCase();
      const names = [...new Set(prices.map((r) => String(r.model).toLowerCase()))].filter((n) => m === n || m.startsWith(`${n}-`)).sort((a, b) => b.length - a.length);
      return names.length ? prices.filter((r) => String(r.model).toLowerCase() === names[0] && String(r.from_date).slice(0, 10) <= day).sort((a, b) => String(b.from_date).localeCompare(String(a.from_date)))[0] || null : null;
    };
    const usdFor = (u, p) => (num(u.in_tokens) * num(p.in_usd) + num(u.audio_tokens) * num(p.audio_usd) + num(u.cached_tokens) * num(p.cache_usd) + num(u.out_tokens) * num(p.out_usd)) / 1e6;
    for (const u of usage) {   // v20: calls logged before the per-model price list → priced now with the official rate of that day (screen only)
      if (num(u.cost_usd) > 0 || !(num(u.in_tokens) + num(u.audio_tokens) + num(u.out_tokens))) continue;
      const p = priceOn(u.model, istDay(u.created_at)); if (!p) continue;
      const d = usdFor(u, p);
      Object.assign(u, { cost_usd: d, cost_inr: d * usdInr, rate_in: num(p.in_usd), rate_audio: num(p.audio_usd), rate_out: num(p.out_usd), rate_cache: num(p.cache_usd), usd_inr: usdInr, _old: true });
    }
    const q = F.q.trim().toLowerCase();
    const list = usage.filter((u) => (F.client === 'all' || String(u.client_id) === F.client) && (F.kind === 'all' || u.kind === F.kind)
      && (F.charged === 'all' || (F.charged === 'charged' ? u.charged : !u.charged))
      && (!q || `${(byId[String(u.client_id)] || {}).business_name || ''} ${u.user_name || ''} ${u.note || ''} ${u.model || ''}`.toLowerCase().includes(q)));
    const T = { n: list.length, chat: 0, voice: 0, tok: 0, usd: 0, cost: 0, pre: 0, gst: 0, paid: 0, short: 0, charged: 0 };
    const per = {};
    for (const u of list) {
      const id = String(u.client_id), p = (per[id] = per[id] || { n: 0, chat: 0, voice: 0, tok: 0, usd: 0, cost: 0, pre: 0, gst: 0, paid: 0, short: 0 });
      for (const o of [T, p]) {
        o.n += o === T ? 0 : 1; o[u.kind === 'transcribe' ? 'voice' : 'chat']++; o.tok += tokensOf(u); o.usd += usdOf(u); o.cost += num(u.cost_inr);
        if (u.charged) { o.pre += num(u.charge_total_inr) / (1 + num(u.charge_gst_pct) / 100); o.gst += num(u.charge_total_inr) - num(u.charge_total_inr) / (1 + num(u.charge_gst_pct) / 100); o.paid += num(u.charge_total_inr); o.short += num(u.charge_short_inr); }
      }
      if (u.charged) T.charged++;
    }
    const tokAvg = (() => { const c = list.filter((u) => u.charged && num(u.charge_token_inr) > 0); return c.length ? c.reduce((a, u) => a + num(u.charge_token_inr), 0) / c.length : null; })();
    if (tokAvg !== null) PK.state.aiTokenAvg = tokAvg;
    const mg = T.pre - T.cost;
    const shown = list.slice(0, F.rows);
    const th = (t, r = '') => `<th class="${PK.cls.th} ${r}">${t}</th>`, td = PK.cls.td;

    const detail = (u) => {
      const L = costLines(u), c = byId[String(u.client_id)];
      return `<div class="mt-2 space-y-2 text-[12px] leading-snug">
        <div class="flex justify-between gap-3"><div><div class="font-semibold text-slate-700">AI model · Gemini · ${esc(u.model || '—')}</div>
          <div class="text-slate-500">metered usage · ${usd(usdOf(u))} · ${nf(tokensOf(u))} tokens</div></div><b class="whitespace-nowrap">${rs4(u.cost_inr)}</b></div>
        ${L.length ? `<div class="rounded-lg bg-slate-50 p-2">${L.map((x) => `<div class="flex justify-between gap-2"><span>${esc(x.l)} · ${nf(x.t)} × $${esc(x.r)}/1M</span><span class="whitespace-nowrap">${usd(x.usd)}</span></div>`).join('')}
          <div class="flex justify-between gap-2 border-t border-slate-200 mt-1 pt-1"><span>× ₹${esc(num(u.usd_inr) || usdInr)} per $</span><span>${rs4(u.cost_inr)}</span></div></div>` : '<div class="text-slate-500">Token detail nahi (v14 se pehle ka call)</div>'}
        <div class="text-slate-500">Exact provider-reported tokens priced at the official model list rate (Standard tier, price on that date). Google invoice discounts, free tier and taxes may differ.</div>
        <div class="border-t border-slate-200 pt-1.5 space-y-0.5">
          <div class="flex justify-between font-semibold"><span>Total admin cost</span><span>${rs4(u.cost_inr)}</span></div>
          ${u.charged ? `<div class="flex justify-between"><span>Customer charge · ${num(u.charge_token_inr) > 0 ? `token ${rs4(u.charge_token_inr)} + service ${rs4(u.charge_service_inr)}` : `fixed rate ${rs4(u.charge_service_inr)}`} + GST ${esc(num(u.charge_gst_pct))}% ${rs4(u.charge_gst_inr)}</span><span class="whitespace-nowrap">${rs4(num(u.charge_total_inr) + num(u.charge_short_inr))}</span></div>
            ${num(u.charge_short_inr) > 0 ? `<div class="flex justify-between text-red-700"><span>Wallet khatam — kam kata</span><span>−${rs4(u.charge_short_inr)}</span></div>` : ''}
            <div class="flex justify-between"><span>Wallet se kata</span><span>${rs4(u.charge_total_inr)}</span></div>`
          : `<div class="flex justify-between"><span>Customer charge</span><span>₹0 · ${u.free ? 'free' : 'charge nahi'}${c ? ` (${u.kind === 'transcribe' ? `voice ${sw(c).voice ? 'ON' : 'OFF'}` : `chat ${sw(c).chat ? 'ON' : 'OFF'}`})` : ''}</span></div>`}
          <div class="flex justify-between font-semibold ${margin(u) >= 0 ? 'text-emerald-700' : 'text-red-700'}"><span>Estimated margin (bina GST)</span><span>${rs4(margin(u))}</span></div>
        </div></div>`;
    };

    // v20: the simple answer first — "Gemini humse kitna leta hai, hum client se kitna lete hain"
    const one = clients.find((c) => String(c.id) === F.client) || null;
    const base = one || (() => { const k = {}; let best = null; for (const c of clients) { const key = JSON.stringify(sw(c)); k[key] = (k[key] || 0) + 1; if (!best || k[key] > k[best]) best = key; } return best ? JSON.parse(best) : sw(null); })();
    const S0 = one ? sw(one) : base;
    const avgOf = (kind) => { const a = list.filter((u) => u.kind === kind); return a.length ? { n: a.length, cost: a.reduce((x, u) => x + num(u.cost_inr), 0) / a.length, u: a } : { n: 0, cost: 0, u: [] }; };
    const simple = [['chat', '💬 AI command', 'likh kar ya bol kar diya hua kaam (AI ne samjha)', 'command'], ['transcribe', '🎤 Mic se bolna', 'voice → text (bol kar likhwana)', 'baar'],
      ...(S0.fixed ? [['command', '🧮 Bina AI command', 'offline reader ne samjha — AI kharcha ₹0', 'command']] : [])].map(([kind, title, hint, unit]) => {
      const a = avgOf(kind), on = kind === 'transcribe' ? S0.voice : S0.chat;
      const pre = !on ? 0 : S0.fixed ? (kind === 'transcribe' ? S0.rateVoice : S0.rateCmd) : (S0.token ? a.cost : 0) + (S0.service ? S0.rate : 0), charge = pre * (1 + S0.gst / 100), earn = pre - a.cost;
      const p27 = a.u.length ? a.u.reduce((x, u) => { const p = priceOn(u.model, '2027-01-01'); return x + (p ? usdFor(u, p) * usdInr : num(u.cost_inr)); }, 0) / a.u.length : 0;
      return { kind, title, hint, unit, a, on, charge, earn, p27 };
    });
    const tot = { cost: T.cost, paidEst: simple.reduce((x, r) => x + (r.on ? r.charge * r.a.n : 0), 0) };
    const money = (n) => (Math.abs(n) < 1 ? rs4(n) : rs(n));
    const simpleBox = `<section class="rounded-2xl border-2 border-emerald-200 bg-white p-3 sm:p-5 space-y-3">
        <div><div class="font-head text-xl font-extrabold">AI humse kitna leta hai? <span class="text-sm font-semibold text-slate-500">(Gemini / Sarvam / jo bhi chuna hai)</span></div>
          <div class="text-sm text-slate-500">${F.range === 'all' ? 'Ab tak' : F.range === 'custom' ? 'Chuni hui dates' : `Pichhle ${esc(F.range === '1' ? '1' : F.range)} din`} ka average · ${one ? esc(one.business_name) : 'sab clients'}${one ? '' : ' (zyada-tar clients ki setting)'}</div></div>
        <div class="grid gap-2">${simple.map((r) => `<div class="rounded-xl border border-slate-200 p-3 grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_1fr] items-center">
            <div><div class="font-bold">${r.title}</div><div class="text-xs text-slate-500">${esc(r.hint)} · ${nf(r.a.n)} baar</div></div>
            <div><div class="text-[11px] font-semibold text-slate-500">AI leta hai (aapse)</div><div class="text-lg font-extrabold text-red-700">${r.a.n ? `${money(r.a.cost)}` : '—'}<span class="text-xs font-semibold text-slate-500"> / ${r.unit}</span></div></div>
            <div><div class="text-[11px] font-semibold text-slate-500">Client se lete hain</div><div class="text-lg font-extrabold ${r.on ? 'text-slate-800' : 'text-slate-400'}">${r.on ? (r.a.n ? money(r.charge) : '—') : 'Free'}${r.on ? `<span class="text-xs font-semibold text-slate-500"> / ${r.unit} (GST ke saath)</span>` : ''}</div></div>
            <div><div class="text-[11px] font-semibold text-slate-500">Aapki kamai</div><div class="text-lg font-extrabold ${r.earn >= 0 ? 'text-emerald-700' : 'text-red-700'}">${r.a.n ? money(r.earn) : '—'}<span class="text-xs font-semibold text-slate-500"> / ${r.unit}</span></div></div></div>`).join('')}</div>
        <div class="text-sm rounded-xl bg-slate-50 p-3 space-y-1">
          <div><b>Kaise lagta hai:</b> Gemini har kaam ke <b>size</b> ke hisaab se paisa leta hai — chhota message kam, lamba message ya lamba jawab zyada. Mic se bolna (voice) chat se sasta hai.${S0.fixed ? ` <b>Client se fixed rate</b> lete hain: command ₹${esc(S0.rateCmd)} · voice → text ₹${esc(S0.rateVoice)} + GST ${esc(S0.gst)}% — kamai = fixed rate − AI kharcha.` : ''}</div>
          ${simple.some((r) => r.a.n && r.p27 > r.a.cost * 1.2) ? `<div>⚠ <b>1 Jan 2027 se Google ka rate double</b> ho raha hai: ${simple.filter((r) => r.a.n).map((r) => `${r.kind === 'chat' ? 'chat' : 'voice'} ≈ ${money(r.p27)} / ${r.unit}`).join(' · ')}. Token cost ON hai to client ka charge apne aap badh jayega.</div>` : ''}
          ${usage.some((u) => u._old) ? '<div class="text-xs text-slate-500">23 Dec ke purane calls us waqt fixed rate se charge hue the — yahan unka Gemini kharcha official rate se dikhaya gaya hai.</div>' : ''}
        </div>
        <div class="flex flex-wrap gap-2 items-center">
          <select data-af="client" class="${PK.cls.input} !h-10 !w-auto"><option value="all">Sab clients</option>${clients.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === F.client ? 'selected' : ''}>${esc(c.business_name)}</option>`).join('')}</select>
          <select data-af="range" class="${PK.cls.input} !h-10 !w-auto">${[['7', '7 din'], ['30', '30 din'], ['90', '90 din'], ['all', 'Ab tak']].map(([v, l]) => `<option value="${v}" ${F.range === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${one ? `<button type="button" data-afedit="${esc(one.id)}" class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark">Is client ka charge badlo</button>` : '<span class="text-xs text-slate-500 self-center">Client ka charge badalne ke liye upar "Sab clients" mein client chuniye, ya neeche poori report mein Edit dabaiye.</span>'}</div>
      </section>`;
    // v33: token usage — total, per AI (Gemini / Sarvam / other), per shop and per login · cards, no sideways scroll
    const provOf = (u) => { const m = String(u.model || '').toLowerCase(); return /gemini/.test(m) ? 'Gemini' : /sarvam|saaras|saarika|bulbul/.test(m) ? 'Sarvam' : (u.model ? String(u.model).split(/[\s/:]/)[0] : 'Other'); };
    const secOf = (u) => { const m = String(u.note || '').match(/·\s*(\d+)\s*s\s*$/); return m ? num(m[1]) : 0; };
    const preOf = (u) => (u.charged ? num(u.charge_total_inr) / (1 + num(u.charge_gst_pct) / 100) : 0);
    const blank = () => ({ n: 0, chat: 0, voice: 0, chatPaid: 0, chatFree: 0, voicePaid: 0, voiceFree: 0, tin: 0, tout: 0, taud: 0, sec: 0, cost: 0, tcost: 0, vcost: 0, pre: 0, paid: 0, prov: {} });
    const add = (o, u) => {
      const pv = provOf(u);
      o.n++; o[u.kind === 'transcribe' ? 'voice' : 'chat']++;
      o[`${u.kind === 'transcribe' ? 'voice' : 'chat'}${u.charged ? 'Paid' : 'Free'}`]++;   // v49: charged vs free, per type
      o.tin += num(u.in_tokens) + num(u.cached_tokens); o.tout += num(u.out_tokens); o.taud += num(u.audio_tokens);
      const tks = num(u.in_tokens) + num(u.cached_tokens) + num(u.out_tokens) + num(u.audio_tokens);
      if (tks) o.tcost += num(u.cost_inr);
      else if (u.kind === 'transcribe' && secOf(u)) { o.sec += secOf(u); o.vcost += num(u.cost_inr); }
      o.cost += num(u.cost_inr); o.pre += preOf(u); o.paid += u.charged ? num(u.charge_total_inr) : 0;
      o.prov[pv] = (o.prov[pv] || 0) + 1;
    };
    const ALL = blank(), PROV = {}, SHOP = {};
    for (const u of list) {
      add(ALL, u);
      const pv = provOf(u); add((PROV[pv] = PROV[pv] || blank()), u);
      const sid = u.client_id === null || u.client_id === undefined || u.client_id === '' ? '_admin' : String(u.client_id);
      const sh = (SHOP[sid] = SHOP[sid] || { ...blank(), users: {} }); add(sh, u);
      const uk = u.user_id || u.user_name || '—';
      const us = (sh.users[uk] = sh.users[uk] || { ...blank(), name: u.user_name || 'Unknown login', ai: {} }); add(us, u);
      if (u.user_name && us.name === 'Unknown login') us.name = u.user_name;
      add((us.ai[pv] = us.ai[pv] || blank()), u);
    }
    const tk = (n) => nf(Math.round(num(n)));
    const per1k = (o) => { const t = o.tin + o.tout + o.taud; return t ? (o.tcost / t) * 1000 : 0; };
    const PC = { Gemini: 'text-blue-700 bg-blue-50 border-blue-200', Sarvam: 'text-orange-700 bg-orange-50 border-orange-200' };
    const pBadge = (pv, n) => `<span class="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${PC[pv] || 'text-slate-700 bg-slate-50 border-slate-200'}">${esc(pv)}${n !== undefined ? ` · ${nf(n)}` : ''}</span>`;
    const cell = (label, v, sub = '', tone = '') => `<div class="min-w-0"><div class="text-[11px] font-semibold text-slate-500">${label}</div><div class="font-extrabold ${tone}">${v}</div>${sub ? `<div class="text-[11px] text-slate-500">${sub}</div>` : ''}</div>`;
    const stats = (o, big = false) => `<div class="grid gap-x-4 gap-y-2 grid-cols-2 sm:grid-cols-4 ${big ? 'lg:grid-cols-7' : 'xl:grid-cols-7'} text-sm">
        ${cell('AI calls', nf(o.n), `chat ${nf(o.chat)} (${nf(o.chatPaid)} charged) · voice ${nf(o.voice)} (${nf(o.voicePaid)} charged)`)}
        ${cell('Input tokens', tk(o.tin), 'jo hum AI ko bhejte hain')}
        ${cell('Output tokens', tk(o.tout), 'jo AI jawab deta hai')}
        ${cell('Voice', o.taud || o.sec ? [o.taud ? `${tk(o.taud)} tokens` : '', o.sec ? `${nf(o.sec)} sec` : ''].filter(Boolean).join(' · ') : '—', o.sec && o.taud ? 'Gemini: tokens · Sarvam: seconds' : o.sec ? 'Sarvam voice: per second' : 'Gemini voice: audio tokens')}
        ${cell('AI ka kharcha', money(o.cost), o.n ? `≈ ${money(o.cost / o.n)} / call` : '', 'text-red-700')}
        ${cell('Client se liya', money(o.pre), `bina GST · GST ke saath ${money(o.paid)}`)}
        ${cell('Aapki kamai', money(o.pre - o.cost), o.pre ? `${Math.round(((o.pre - o.cost) / Math.max(o.pre, 1e-9)) * 100)}% margin` : 'free calls', o.pre - o.cost >= 0 ? 'text-emerald-700' : 'text-red-700')}
      </div>`;
    const provCards = Object.entries(PROV).sort((a, b) => b[1].cost - a[1].cost).map(([pv, o]) => `<div class="rounded-xl border ${PC[pv] ? PC[pv].split(' ').slice(2).join(' ') : 'border-slate-200'} p-3 space-y-2">
        <div class="flex flex-wrap items-center gap-2">${pBadge(pv)}<span class="text-xs text-slate-500">${per1k(o) ? `≈ ${rs4(per1k(o))} per 1,000 tokens` : ''}${o.sec ? ` · ≈ ${rs4((o.vcost / o.sec) * 60)} per voice minute` : ''}</span></div>
        ${stats(o)}</div>`).join('');
    const chip = (icon, label, paid, free) => (paid + free ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50">${icon} ${label}: <b class="text-emerald-700">${nf(paid)} charged</b> · <b class="${free ? 'text-red-700' : 'text-slate-500'}">${nf(free)} free</b></span>` : '');
    const paidChips = (o) => chip('💬', 'Typed msg', o.chatPaid, o.chatFree) + chip('🎤', 'Voice', o.voicePaid, o.voiceFree);
    const shopName = (sid) => (sid === '_admin' ? 'Super Admin (test / AI Setup)' : (byId[sid] || {}).business_name || `Deleted shop (#${sid})`);
    const shopCards = Object.entries(SHOP).sort((a, b) => b[1].cost - a[1].cost || b[1].n - a[1].n).map(([sid, o]) => {
      const users = Object.values(o.users).sort((a, b) => b.cost - a.cost || b.n - a.n);
      return `<details class="rounded-xl border border-slate-200 bg-white" ${F.client !== 'all' || F.tokOpen.has(sid) ? 'open' : ''} data-tokshop="${esc(sid)}">
        <summary class="cursor-pointer select-none p-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="font-bold">${esc(shopName(sid))}</span>
          <span class="text-xs text-slate-500">${nf(users.length)} login · ${nf(o.n)} calls · ${tk(o.tin + o.tout + o.taud)} tokens${o.sec ? ` · ${nf(o.sec)} sec voice` : ''}</span>
          <span class="flex flex-wrap gap-1">${Object.entries(o.prov).map(([pv, n]) => pBadge(pv, n)).join('')}</span>
          <span class="ml-auto text-sm whitespace-nowrap"><b class="text-red-700">${money(o.cost)}</b> kharcha · <b class="${o.pre - o.cost >= 0 ? 'text-emerald-700' : 'text-red-700'}">${money(o.pre - o.cost)}</b> kamai</span>
          <span class="basis-full flex flex-wrap gap-1.5 text-[11px]">${paidChips(o)}</span>
        </summary>
        <div class="px-3 pb-3 space-y-3">
          ${sid !== '_admin' && byId[sid] ? `<div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">Charge: chat ${onOff(sw(byId[sid]).chat)} voice ${onOff(sw(byId[sid]).voice)} token ${onOff(sw(byId[sid]).token)} service ${sw(byId[sid]).service ? `₹${esc(sw(byId[sid]).rate)}` : 'OFF'}
            <button type="button" data-afedit="${esc(sid)}" class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark ml-auto">Charge badlo</button></div>` : ''}
          ${stats(o)}
          <div class="space-y-2">${users.map((us) => `<div class="rounded-lg bg-slate-50 border border-slate-100 p-2.5 space-y-2">
            <div class="flex flex-wrap items-center gap-2"><span class="font-semibold">👤 ${esc(us.name)}</span>${Object.entries(us.ai).map(([pv, a]) => pBadge(pv, a.n)).join('')}<span class="flex flex-wrap gap-1.5 text-[11px]">${paidChips(us)}</span></div>
            ${stats(us)}
            ${Object.keys(us.ai).length > 1 ? `<div class="grid gap-1 sm:grid-cols-2">${Object.entries(us.ai).map(([pv, a]) => `<div class="text-[12px] text-slate-600">${pBadge(pv)} ${nf(a.n)} calls · in ${tk(a.tin)} · out ${tk(a.tout)}${a.taud ? ` · audio ${tk(a.taud)}` : ''}${a.sec ? ` · ${nf(a.sec)} sec` : ''} · <b class="text-red-700">${money(a.cost)}</b></div>`).join('')}</div>` : ''}
          </div>`).join('')}</div>
        </div></details>`;
    }).join('');
    const tokenBox = `<section class="rounded-2xl border-2 border-violet-200 bg-white p-3 sm:p-5 space-y-3" data-tokreport>
        <div class="flex flex-wrap items-start gap-2">
          <div class="flex-1 min-w-[220px]"><div class="font-head text-xl font-extrabold">🔢 Token usage — kaun kitna use kar raha hai</div>
            <div class="text-sm text-slate-500">${F.range === 'all' ? 'Ab tak' : F.range === 'custom' ? 'Chuni hui dates' : F.range === '1' ? 'Aaj (24 ghante)' : `Pichhle ${esc(F.range)} din`} · ${one ? esc(one.business_name) : 'sab clients'} · Gemini / Sarvam ka asli kharcha har call ke tokens × us din ke official rate se</div></div>
          <button type="button" data-tok-csv class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">⬇ Excel (CSV)</button>
        </div>
        ${list.length ? `<div class="rounded-xl border border-slate-200 p-3 space-y-2 bg-slate-50/60"><div class="font-bold">Sab milake (total)</div>${stats(ALL, true)}</div>
        <div class="space-y-2"><div class="font-bold">AI ke hisaab se</div>${provCards}</div>
        <div class="space-y-2"><div class="font-bold">Shop aur login ke hisaab se <span class="text-xs font-semibold text-slate-500">(shop par dabaiye → har login)</span></div>${shopCards}</div>`
        : '<p class="text-sm text-slate-500 py-4 text-center">Is time mein koi AI call nahi hua.</p>'}
      </section>`;
    // v44: one filter bar + 4 tabs (Summary · Shop-wise · Har call · Charge & rates) — was one long page
    const TABS = [['summary', '📊 Summary'], ['shops', '🏪 Shop-wise'], ['calls', '🧾 Har call'], ['settings', '⚙️ Charge & rates']];
    if (!TABS.some(([k]) => k === F.tab)) F.tab = 'summary';
    const per1kTxt = (o) => (per1k(o) ? `≈ ${rs4(per1k(o))} / 1,000 tokens` : '');
    const loss = mg < -0.005;
    const suggest = (cost) => Math.max(0.05, Math.ceil(cost * 2 * 100) / 100);   // ~2× of AI cost, before GST
    const sumTab = `<div class="space-y-4">
        <div class="grid gap-3 sm:grid-cols-3">
          ${kpi('AI ka kharcha (aap dete hain)', money(T.cost), `${nf(T.n)} AI calls · chat ${nf(T.chat)} · voice ${nf(T.voice)}`, 'text-red-700')}
          ${kpi('Client se liya (bina GST)', money(T.pre), `GST ke saath ${money(T.paid)} wallet se kata`)}
          ${kpi(loss ? 'Nuksaan' : 'Aapki kamai', money(Math.abs(mg)), T.pre ? `${Math.round((mg / Math.max(T.pre, 1e-9)) * 100)}% margin` : 'abhi koi charge nahi liya', loss ? 'text-red-700' : 'text-emerald-700')}
        </div>
        <div class="rounded-xl p-3 text-sm ${loss ? 'bg-red-50 border border-red-200 text-red-900' : 'bg-emerald-50 border border-emerald-200 text-emerald-900'}">
          ${loss ? `<b>⚠ Abhi nuksaan ho raha hai.</b> AI ka kharcha (${money(T.cost)}) client charge (${money(T.pre)}) se zyada hai. Neeche “Sujhav” wala charge lagaiye — <button type="button" data-aftab="settings" class="underline font-semibold">Charge & rates</button> mein shop ka <b>Edit</b> dabaiye.`
            : `<b>👍 Sab theek.</b> Har ₹1 AI kharche par aap ${T.cost ? money(T.pre / T.cost) : '—'} le rahe hain.`}
        </div>
        <section class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 space-y-2">
          <div class="font-head text-lg font-bold">Ek kaam ka hisaab <span class="text-sm font-semibold text-slate-500">(average · ${one ? esc(one.business_name) : 'zyada-tar shops ki setting'})</span></div>
          ${simple.map((r) => `<div class="rounded-xl border border-slate-200 p-3 grid gap-2 grid-cols-2 sm:grid-cols-5 items-center">
            <div class="col-span-2 sm:col-span-1"><div class="font-bold">${r.title}</div><div class="text-xs text-slate-500">${esc(r.hint)} · ${nf(r.a.n)} baar</div></div>
            <div><div class="text-[11px] font-semibold text-slate-500">AI leta hai</div><div class="font-extrabold text-red-700">${r.a.n ? money(r.a.cost) : '—'}</div></div>
            <div><div class="text-[11px] font-semibold text-slate-500">Client deta hai</div><div class="font-extrabold">${r.on ? (r.a.n ? money(r.charge) : '—') : '<span class="text-slate-400">Free</span>'}</div>${r.on ? '<div class="text-[10px] text-slate-500">GST ke saath</div>' : ''}</div>
            <div><div class="text-[11px] font-semibold text-slate-500">Kamai</div><div class="font-extrabold ${r.earn >= 0 ? 'text-emerald-700' : 'text-red-700'}">${r.a.n ? money(r.earn) : '—'}</div></div>
            <div><div class="text-[11px] font-semibold text-slate-500">Sujhav (bina GST)</div><div class="font-extrabold text-wa-dark">${r.a.n ? money(suggest(r.a.cost)) : '—'}</div><div class="text-[10px] text-slate-500">≈ AI kharche ka 2×</div></div>
          </div>`).join('')}
          ${simple.some((r) => r.a.n && r.p27 > r.a.cost * 1.2) ? `<p class="text-xs text-amber-800">⚠ 1 Jan 2027 se Google ka rate badh raha hai: ${simple.filter((r) => r.a.n).map((r) => `${r.kind === 'chat' ? 'chat' : 'voice'} ≈ ${money(r.p27)}`).join(' · ')}. “Token cost” ON hai to client ka charge apne aap badhega.</p>` : ''}
        </section>
        <section class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 space-y-2">
          <div class="font-head text-lg font-bold">Kaunsa AI kitna leta hai</div>
          ${Object.keys(PROV).length ? Object.entries(PROV).sort((a, b) => b[1].cost - a[1].cost).map(([pv, o]) => `<div class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 p-3">
            ${pBadge(pv)}<span class="text-sm">${nf(o.n)} calls</span><span class="text-sm">kharcha <b class="text-red-700">${money(o.cost)}</b></span>
            <span class="text-sm">ek call ≈ <b>${o.n ? money(o.cost / o.n) : '—'}</b></span><span class="text-sm">liya <b>${money(o.pre)}</b></span>
            <span class="text-sm ml-auto">kamai <b class="${o.pre - o.cost >= 0 ? 'text-emerald-700' : 'text-red-700'}">${money(o.pre - o.cost)}</b></span></div>`).join('') : '<p class="text-sm text-slate-500">Koi AI call nahi.</p>'}
          <p class="text-xs text-slate-500">Sarvam Gemini se kaafi sasta hai. AI Setup keys mein main AI chun sakte hain.</p>
        </section>
        ${list.length ? `<details class="rounded-2xl border border-slate-200 bg-white"><summary class="cursor-pointer select-none px-4 py-3 font-semibold min-h-[48px] flex items-center">🔢 Tokens ka detail (technical)</summary>
          <div class="px-3 pb-3 space-y-3 text-sm">
            <p class="text-xs text-slate-500"><b>Call</b> = ek baar AI se kaam karwana (ek message ya ek voice note). <b>Token</b> = text ka chhota tukda (≈ 3–4 akshar) — AI isi par paisa leta hai. <b>Input</b> = jo hum bhejte hain (message + shop ki item/party list), <b>Output</b> = AI ka jawab.</p>
            <div class="rounded-xl border border-slate-200 p-3 bg-slate-50/60"><div class="font-bold mb-1">Sab milake</div>${stats(ALL, true)}</div>
            ${Object.entries(PROV).map(([pv, o]) => `<div class="rounded-xl border border-slate-200 p-3"><div class="flex flex-wrap items-center gap-2 mb-1">${pBadge(pv)}<span class="text-xs text-slate-500">${per1kTxt(o)}${o.sec ? ` · ≈ ${rs4((o.vcost / o.sec) * 60)} / voice minute` : ''}</span></div>${stats(o)}</div>`).join('')}
          </div></details>` : ''}
      </div>`;
    const shopTab = `<div class="space-y-2">
        <div class="flex flex-wrap items-center gap-2"><p class="text-sm text-slate-500 flex-1">Har shop ka AI kharcha aur kamai · shop par dabaiye → har login ka hisaab</p>
          <button type="button" data-tok-csv class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">⬇ Excel (CSV)</button></div>
        ${shopCards || '<p class="text-sm text-slate-500 py-4 text-center">Is time mein koi AI call nahi hua.</p>'}
      </div>`;
    const callsTab = `<div class="space-y-3">
      <section class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
        <div class="font-head text-lg font-bold">Har AI call ka hisaab</div>
        <div class="text-sm text-slate-600 mt-1">${nf(T.n)} AI calls match the current filter · chat ${nf(T.chat)} · voice ${nf(T.voice)} · <b>${rs(T.paid)}</b> billed (GST ₹${esc(r2(T.gst))}) · admin cost <b class="text-red-700">${rs(T.cost)}</b> (${usd(T.usd)})</div>
        <div class="text-sm text-slate-600">AI tokens: <b>${nf(T.tok)}</b> across ${nf(T.n)} calls ≈ ${rs(T.cost)} (${usd(T.usd)}) · margin (bina GST): <b class="${mg >= 0 ? 'text-emerald-700' : 'text-red-700'}">${rs(mg)}</b>${T.short > 0 ? ` · wallet khatam hone se kam kata: ${rs(T.short)}` : ''}
          · <button type="button" data-af-csv class="underline text-wa-dark">Vendor cost report (CSV)</button> · <button type="button" data-af-json class="underline text-wa-dark">JSON</button></div>
      </section>
      <div class="flex flex-wrap gap-2 items-end">
        <input data-af="q" class="${PK.cls.input} !h-10 flex-1 min-w-[180px]" placeholder="Search client, user, message, model…" value="${esc(F.q)}">
        <select data-af="kind" class="${PK.cls.input} !h-10 !w-auto">${[['all', 'Sab'], ['chat', 'AI command'], ['transcribe', 'Voice → text'], ['command', 'Bina AI command']].map(([v, l]) => `<option value="${v}" ${F.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select data-af="charged" class="${PK.cls.input} !h-10 !w-auto">${[['all', 'Charged + free'], ['charged', 'Charged'], ['free', 'Free']].map(([v, l]) => `<option value="${v}" ${F.charged === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select data-af="rows" class="${PK.cls.input} !h-10 !w-auto">${[50, 100, 200, 500].map((n) => `<option value="${n}" ${F.rows === n ? 'selected' : ''}>${n} rows</option>`).join('')}</select>
      </div>
      <section class="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <table class="w-full text-sm min-w-[1000px]"><thead><tr class="border-b border-slate-200">${th('Date & time')}${th('Customer')}${th('Type')}${th('Model')}${th('Tokens', 'text-right')}${th('Customer charge', 'text-right')}${th('Admin cost (provider)')}${th('Message')}</tr></thead>
        <tbody>${shown.length ? shown.map((u) => { const c = byId[String(u.client_id)], o = F.open.has(String(u.id)); return `<tr class="border-b border-slate-100 align-top">
          <td class="${td} whitespace-nowrap">${esc(tm(u.created_at))}</td>
          <td class="${td}"><div class="font-semibold">${esc(c ? c.business_name : u.client_id ? `Deleted shop (#${u.client_id})` : 'Super Admin')}</div><div class="text-[11px] text-slate-500">${esc(u.user_name || '')}</div></td>
          <td class="${td}">${u.kind === 'transcribe' ? PK.badge('blue', 'voice → text') : u.kind === 'command' ? PK.badge('amber', 'bina AI') : PK.badge('gray', 'command')}</td>
          <td class="${td} text-xs">${esc(u.model || '')}</td>
          <td class="${td} text-right whitespace-nowrap">${nf(tokensOf(u))}<div class="text-[11px] text-slate-500">in ${nf(num(u.in_tokens) + num(u.audio_tokens) + num(u.cached_tokens))} · out ${nf(u.out_tokens)}</div></td>
          <td class="${td} text-right whitespace-nowrap">${u.charged ? `<b>${rs4(u.charge_total_inr)}</b><div class="text-[11px] text-slate-500">GST ${rs4(u.charge_gst_inr)}</div>` : `<span class="text-slate-400">${u.free ? 'free' : '₹0'}</span>`}</td>
          <td class="${td} min-w-[300px]"><button type="button" data-afopen="${esc(u.id)}" class="w-full text-left rounded-lg border ${o ? 'border-wa' : 'border-slate-200'} px-2 py-1 hover:border-wa"><b>${o ? '▾' : '▸'} ${rs4(u.cost_inr)}</b> <span class="text-[11px] text-slate-500">${usd(usdOf(u))} · margin <span class="${margin(u) >= 0 ? 'text-emerald-700' : 'text-red-700'}">${rs4(margin(u))}</span></span></button>${o ? detail(u) : ''}</td>
          <td class="${td} text-xs text-slate-600 max-w-[220px] break-words">${esc(u.note || '')}</td></tr>`; }).join('') : `<tr><td colspan="8" class="${td} text-center text-slate-500 py-8">Is filter mein koi AI call nahi.</td></tr>`}</tbody></table>
        ${list.length > shown.length ? `<p class="text-xs text-slate-500 p-3">${nf(shown.length)} of ${nf(list.length)} dikha rahe hain — "rows" badhaiye ya CSV nikaliye.</p>` : ''}
      </section>
      </div>`;
    const setTab = `<div class="space-y-4">
        <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm space-y-1">
          <div><b>Fixed rate (naya):</b> client har step ka tay ₹ deta hai + GST — <b>command</b> (likha / bola / bina AI) aur <b>voice → text</b> alag. AI kitna bhi le, client ka charge same; kamai = rate − AI kharcha.</div>
          <div><b>AI cost + service (purana):</b> client ka charge = <b>Token cost</b> (AI ka asli kharcha, ON ho to) + <b>Service charge</b> (aapka fixed ₹ per call) + GST.</div>
          <div class="text-xs text-slate-500">Nuksaan band karne ke liye: Token cost ON rakhiye aur Service charge ~₹0.10–0.30 rakhiye, ya “Voice” bhi ON kariye. Client ko sirf charge + GST dikhta hai — aapka kharcha aur kamai nahi.</div>
        </div>
      <section class="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <table class="w-full text-sm min-w-[980px]"><thead><tr class="border-b border-slate-200 bg-slate-50">${th('Client')}${th('Calls', 'text-right')}${th('Tokens', 'text-right')}${th('Admin cost', 'text-right')}${th('Charge (bina GST)', 'text-right')}${th('GST', 'text-right')}${th('Client ne diya', 'text-right')}${th('Margin', 'text-right')}${th('Switches')}${th('')}</tr></thead>
        <tbody>${clients.filter((c) => F.client === 'all' || String(c.id) === F.client).map((c) => { const p = per[String(c.id)] || { n: 0, chat: 0, voice: 0, tok: 0, usd: 0, cost: 0, pre: 0, gst: 0, paid: 0 }, s = sw(c), k = p.pre - p.cost; return `<tr class="border-b border-slate-100">
          <td class="${td}"><div class="flex items-center gap-2">${PK.logoHTML ? PK.logoHTML(c, 28) : ''}<span class="font-semibold">${esc(c.business_name)}</span></div></td>
          <td class="${td} text-right whitespace-nowrap">${nf(p.n)}<div class="text-[11px] text-slate-500">chat ${nf(p.chat)} · voice ${nf(p.voice)}</div></td>
          <td class="${td} text-right">${nf(p.tok)}</td>
          <td class="${td} text-right whitespace-nowrap text-red-700">${rs(p.cost)}<div class="text-[11px] text-slate-500">${usd(p.usd)}</div></td>
          <td class="${td} text-right whitespace-nowrap">${rs(p.pre)}</td><td class="${td} text-right whitespace-nowrap">${rs(p.gst)}</td>
          <td class="${td} text-right whitespace-nowrap font-bold">${rs(p.paid)}</td>
          <td class="${td} text-right whitespace-nowrap font-semibold ${k >= 0 ? 'text-emerald-700' : 'text-red-700'}">${rs(k)}</td>
          <td class="${td} text-[11px] whitespace-nowrap">${s.fixed ? `<b>Fixed</b> · Command ${s.chat ? `₹${esc(s.rateCmd)}` : 'OFF'} · Voice ${s.voice ? `₹${esc(s.rateVoice)}` : 'OFF'}<br>+ GST ${esc(s.gst)}%` : `Chat ${onOff(s.chat)} Voice ${onOff(s.voice)}<br>Token ${onOff(s.token)} Service ${s.service ? `₹${esc(s.rate)}` : 'OFF'} · GST ${esc(s.gst)}%`}</td>
          <td class="${td} text-right"><button data-afedit="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button></td></tr>`; }).join('')}</tbody></table>
      </section>
      <form id="af-prices" class="rounded-2xl border border-red-200 bg-red-50/40 p-3 space-y-2">
        <div><div class="font-bold">🔒 Official Gemini price list (sirf Super Admin)</div><div class="text-xs text-slate-500">$ per 1M tokens · Standard paid tier · har call us din ka rate leta hai · source: ai.google.dev/gemini-api/docs/pricing (23 Dec 2026 ko check kiya)</div></div>
        <div class="overflow-x-auto"><table class="w-full text-sm min-w-[760px]"><thead><tr class="border-b border-red-200">${th('Model')}${th('From date')}${th('$ input')}${th('$ audio')}${th('$ output')}${th('$ cached')}${th('Note')}${th('')}</tr></thead>
          <tbody data-prows>${prices.map((p, i) => `<tr data-prow="${i}" class="border-b border-red-100">
            <td class="py-1 pr-2"><input name="model" class="${PK.cls.input} !h-9" value="${esc(p.model)}"></td><td class="py-1 pr-2"><input name="from_date" type="date" class="${PK.cls.input} !h-9" value="${esc(String(p.from_date).slice(0, 10))}"></td>
            ${['in_usd', 'audio_usd', 'out_usd', 'cache_usd'].map((k) => `<td class="py-1 pr-2"><input name="${k}" type="number" min="0" step="0.0001" class="${PK.cls.input} !h-9 w-24" value="${esc(num(p[k]))}"></td>`).join('')}
            <td class="py-1 pr-2"><input name="note" class="${PK.cls.input} !h-9" value="${esc(p.note || '')}"></td><td class="py-1"><button type="button" data-pdel="${i}" class="${PK.cls.btnSm} bg-white border border-slate-300" aria-label="Delete row">✕</button></td></tr>`).join('')}</tbody></table></div>
        <div class="flex flex-wrap items-end gap-2">
          <button type="button" data-padd class="${PK.cls.btnSm} bg-white border border-slate-300">+ Model / nayi date</button>
          <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">₹ per $</span><input name="usd_inr" type="number" min="1" step="0.01" class="${PK.cls.input} !h-9 w-28" value="${esc(usdInr)}"></label>
          <button class="${PK.cls.btnSm} bg-ink text-white">Save price list</button>
          <span class="text-xs text-slate-500">Naye calls par lagega · purane calls apna rate saath rakhte hain</span>
        </div>
      </form>
      </div>`;
    box.innerHTML = `<div class="space-y-4">
      <div class="flex flex-wrap gap-2 items-center rounded-2xl border border-slate-200 bg-white p-3">
        <select data-af="client" class="${PK.cls.input} !h-10 !w-auto" aria-label="Client"><option value="all">Sab clients</option>${clients.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === F.client ? 'selected' : ''}>${esc(c.business_name)}</option>`).join('')}</select>
        <select data-af="range" class="${PK.cls.input} !h-10 !w-auto" aria-label="Samay">${[['1', 'Aaj (24 ghante)'], ['7', '7 din'], ['30', '30 din'], ['90', '90 din'], ['all', 'Ab tak'], ['custom', 'Dates…']].map(([v, l]) => `<option value="${v}" ${F.range === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${F.range === 'custom' ? `<input type="date" data-af="from" class="${PK.cls.input} !h-10 !w-auto" value="${esc(F.from)}"><input type="date" data-af="to" class="${PK.cls.input} !h-10 !w-auto" value="${esc(F.to)}">` : ''}
        ${one ? `<button type="button" data-afedit="${esc(one.id)}" class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark">Is client ka charge badlo</button>` : ''}
      </div>
      <div class="flex overflow-x-auto gap-1 border-b border-slate-200" role="tablist">
        ${TABS.map(([k, l]) => `<button type="button" role="tab" data-aftab="${k}" aria-selected="${F.tab === k}" class="flex-none px-4 min-h-[46px] font-head font-bold border-b-4 whitespace-nowrap ${F.tab === k ? 'border-wa text-wa-dark' : 'border-transparent text-slate-500 hover:text-ink'}">${l}</button>`).join('')}
      </div>
      <div data-afpane="summary" class="${F.tab === 'summary' ? '' : 'hidden'}">${sumTab}</div>
      <div data-afpane="shops" class="${F.tab === 'shops' ? '' : 'hidden'}">${shopTab}</div>
      <div data-afpane="calls" class="${F.tab === 'calls' ? '' : 'hidden'}">${callsTab}</div>
      <div data-afpane="settings" class="${F.tab === 'settings' ? '' : 'hidden'}">${setTab}</div>
    </div>`;
    box.querySelectorAll('[data-aftab]').forEach((b) => (b.onclick = () => {
      F.tab = b.dataset.aftab;
      box.querySelectorAll('[data-afpane]').forEach((p) => p.classList.toggle('hidden', p.dataset.afpane !== F.tab));
      box.querySelectorAll('[role=tab][data-aftab]').forEach((t) => { const on = t.dataset.aftab === F.tab; t.setAttribute('aria-selected', on); t.classList.toggle('border-wa', on); t.classList.toggle('text-wa-dark', on); t.classList.toggle('border-transparent', !on); t.classList.toggle('text-slate-500', !on); });
    }));
    box.querySelectorAll('[data-tokshop]').forEach((d) => d.addEventListener('toggle', () => { if (d.open) F.tokOpen.add(d.dataset.tokshop); else F.tokOpen.delete(d.dataset.tokshop); }));
    { const tb = box.querySelector('[data-tok-csv]'); if (tb) tb.onclick = () => {
      const out = [];
      const put = (level, shop, login, ai, o) => out.push({ level, shop, login, ai, calls: o.n, chat: o.chat, voice: o.voice, input_tokens: Math.round(o.tin), output_tokens: Math.round(o.tout), audio_tokens: Math.round(o.taud), voice_seconds: o.sec, ai_cost_inr: r2(o.cost * 100) / 100, charged_bina_gst_inr: r2(o.pre), charged_with_gst_inr: r2(o.paid), margin_inr: r2(o.pre - o.cost) });
      put('TOTAL', 'Sab', '', 'All', ALL);
      for (const [pv, o] of Object.entries(PROV)) put('AI', 'Sab', '', pv, o);
      for (const [sid, o] of Object.entries(SHOP)) {
        put('SHOP', shopName(sid), '', Object.keys(o.prov).join(' + '), o);
        for (const us of Object.values(o.users)) for (const [pv, a] of Object.entries(us.ai)) put('LOGIN', shopName(sid), us.name, pv, a);
      }
      PK.u.downloadCSV(`ai-token-usage-${tag}.csv`, Object.keys(out[0]).map((k) => ({ label: k, csv: (r) => r[k] })), out);
    }; }

    const set = (k, v) => { F[k] = v; again(); };
    box.querySelector('[data-af="q"]').oninput = PK.u.debounce((e) => set('q', e.target.value), 400);
    box.querySelectorAll('select[data-af], input[type=date][data-af]').forEach((s) => (s.onchange = () => set(s.dataset.af, s.dataset.af === 'rows' ? num(s.value) : s.value)));
    box.querySelectorAll('[data-afopen]').forEach((b) => (b.onclick = () => { const k = b.dataset.afopen; if (F.open.has(k)) F.open.delete(k); else F.open.add(k); again(); }));
    box.querySelectorAll('[data-afedit]').forEach((b) => (b.onclick = () => rateForm(clients.find((c) => String(c.id) === b.dataset.afedit), again)));
    const rowsOut = list.map((u) => ({ date: u.created_at, client: (byId[String(u.client_id)] || {}).business_name || u.client_id || 'Super Admin', user: u.user_name || '', type: u.kind, model: u.model, input_tokens: num(u.in_tokens), audio_tokens: num(u.audio_tokens), cached_tokens: num(u.cached_tokens), output_tokens: num(u.out_tokens),
      rate_in_usd_per_1m: num(u.rate_in), rate_audio_usd_per_1m: num(u.rate_audio), rate_cache_usd_per_1m: num(u.rate_cache), rate_out_usd_per_1m: num(u.rate_out), admin_cost_usd: r2(usdOf(u) * 1e4) / 1e4, inr_per_usd: num(u.usd_inr) || usdInr, admin_cost_inr: num(u.cost_inr),
      charged: !!u.charged, charge_token_inr: num(u.charge_token_inr), charge_service_inr: num(u.charge_service_inr), gst_pct: num(u.charge_gst_pct), gst_inr: num(u.charge_gst_inr), charged_total_inr: num(u.charge_total_inr), short_inr: num(u.charge_short_inr), margin_inr: Math.round(margin(u) * 1e4) / 1e4, message: u.note || '' }));
    const tag = `${F.range === 'custom' ? `${F.from || 'start'}-to-${F.to || 'today'}` : `${F.range}d`}`;
    box.querySelector('[data-af-csv]').onclick = () => PK.u.downloadCSV(`ai-vendor-cost-${tag}.csv`, Object.keys(rowsOut[0] || { date: 0 }).map((k) => ({ label: k, csv: (r) => r[k] })), rowsOut);
    box.querySelector('[data-af-json]').onclick = () => {
      const blob = new Blob([JSON.stringify({ filter: { ...F, open: undefined }, totals: { calls: T.n, tokens: T.tok, admin_cost_inr: r2(T.cost), admin_cost_usd: T.usd, billed_inr: r2(T.paid), gst_inr: r2(T.gst), margin_inr: r2(mg) }, calls: rowsOut }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ai-vendor-cost-${tag}.json`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    };
    // price list
    const pf = box.querySelector('#af-prices');
    let removed = [];
    pf.querySelector('[data-padd]').onclick = () => {
      const tr = document.createElement('tr'); tr.dataset.prow = 'new'; tr.className = 'border-b border-red-100';
      tr.innerHTML = `<td class="py-1 pr-2"><input name="model" class="${PK.cls.input} !h-9" placeholder="gemini-…"></td><td class="py-1 pr-2"><input name="from_date" type="date" class="${PK.cls.input} !h-9" value="${PK.u.today()}"></td>${['in_usd', 'audio_usd', 'out_usd', 'cache_usd'].map((k) => `<td class="py-1 pr-2"><input name="${k}" type="number" min="0" step="0.0001" class="${PK.cls.input} !h-9 w-24" value="0"></td>`).join('')}<td class="py-1 pr-2"><input name="note" class="${PK.cls.input} !h-9"></td><td></td>`;
      pf.querySelector('[data-prows]').appendChild(tr);
    };
    pf.querySelectorAll('[data-pdel]').forEach((b) => (b.onclick = () => { const p = prices[Number(b.dataset.pdel)]; if (p) removed.push(p); b.closest('tr').remove(); }));
    pf.onsubmit = async (e) => {
      e.preventDefault();
      const rowsIn = [...pf.querySelectorAll('[data-prow]')].map((tr) => { const g = (n) => tr.querySelector(`[name="${n}"]`).value; return { model: g('model').trim().toLowerCase(), from_date: g('from_date') || '2000-01-01', in_usd: Math.max(0, num(g('in_usd'))), audio_usd: Math.max(0, num(g('audio_usd'))), out_usd: Math.max(0, num(g('out_usd'))), cache_usd: Math.max(0, num(g('cache_usd'))), note: g('note').trim() || null, updated_at: new Date().toISOString() }; }).filter((r) => r.model);
      try {
        const keep = new Set(rowsIn.map((r) => `${r.model}|${r.from_date}`));
        for (const p of [...removed, ...prices]) if (!keep.has(`${p.model}|${String(p.from_date).slice(0, 10)}`)) await PK.db.run(PK.sb.from('pk_ai_prices').delete().eq('model', p.model).eq('from_date', String(p.from_date).slice(0, 10)).select('model'));
        for (const r of rowsIn) {
          const upd = await PK.db.run(PK.sb.from('pk_ai_prices').update(r).eq('model', r.model).eq('from_date', r.from_date).select('model'));
          if (!upd.length) await PK.db.run(PK.sb.from('pk_ai_prices').insert(r).select('model'));
        }
        const ui = Math.max(1, num(pf.elements.usd_inr.value));
        if (ui !== usdInr) await PK.db.run(PK.sb.from('pk_ai_cost').update({ usd_inr: ui, updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
        PK.toast('Price list save ho gaya — naye calls isi se ginenge (1 minute mein)'); again();
      } catch (x) { PK.toast(x.message, 'error'); }
    };
  }

  /* ------------------------------------------------------------------
     Shop owner (and Super Admin viewing a shop) → sidebar "AI Fee"
     Shows ONLY what was charged + GST.
     ------------------------------------------------------------------ */
  PK.register('aifee', {
    managersOnly: true,
    async render(root) {
      const c = PK.client();
      // v17: Super Admin with no shop selected → the full AI usage report here (was a blank page)
      if (!c && PK.isAdmin()) { root.innerHTML = `<div class="space-y-3"><div><h1 class="font-head text-3xl font-extrabold leading-none">AI Fee</h1><p class="text-sm text-slate-500 mt-1">Sab clients · har AI call ka token kharcha aur charge (shop chunkar uska page bhi dekh sakte hain)</p></div><div data-af-admin></div></div>`; return admin(root.querySelector('[data-af-admin]')); }
      if (!c || !PK.canManageStaff()) { root.innerHTML = `<div class="${PK.cls.card} p-6 text-slate-500">Koi shop select nahi.</div>`; return; }
      root.innerHTML = '<div class="text-slate-400 py-8 text-center">Loading…</div>';
      if (PK.loadBrand) await PK.loadBrand();
      const s = sw(c), bal = num(c.wallet_balance), isAdm = PK.isAdmin();
      let tx = [], txErr = '';
      try { tx = await PK.db.run(PK.sb.from('wallet_txns').select('*').eq('client_id', String(c.id)).order('created_at', { ascending: false }).limit(300)); } catch (e) { txErr = e.message; }
      const s30 = since30(), U = { msgs: 0, voice: 0, spk: 0, pre: 0, speak: 0, gst: 0, paid: 0, ai: 0 };
      for (const t of tx) {
        if (t.created_at < s30 || !['ai', 'speak'].includes(t.kind)) continue;
        const x = split(t, c); U.gst += x.gst; U.paid -= num(t.amount);
        if (t.kind === 'speak') { U.spk++; U.speak += x.pre; } else { if ((t.meta || {}).kind === 'transcribe') U.voice++; else U.msgs++; U.pre += x.pre; U.ai -= num(t.amount); }
      }
      const avg = U.msgs + U.voice ? U.ai / (U.msgs + U.voice) : 0;
      const kind = (t) => ({ credit: 'Recharge', debit: 'Deduct', adjust: 'Adjust', speak: 'AI Speaking' }[t.kind] || (t.kind === 'ai' ? ((t.meta || {}).kind === 'transcribe' ? 'Voice → text' : 'Command') : t.kind));
      root.innerHTML = `<div class="space-y-5">
        <div><h1 class="font-head text-3xl font-extrabold leading-none">AI Fee</h1>
          <p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · AI ke charges aapke wallet se katte hain</p></div>
        <div class="grid sm:grid-cols-3 gap-3">
          ${kpi('AI wallet', rs(bal), avg > 0 ? `~${nf(Math.floor(bal / avg))} AI message baaki (average se)` : s.chat ? '' : 'AI chat free', bal < Math.max(avg, 0.5) * 20 ? 'text-red-600' : 'text-emerald-700')}
          ${kpi('30 din ka AI kharcha', rs(U.paid), `${nf(U.msgs)} AI msg · ${nf(U.voice)} voice · ${nf(U.spk)} spoken · GST ke saath`)}
          ${kpi('Average har AI message', avg > 0 ? rs4(avg) : '—', 'GST ke saath · chhota sawaal kam, lamba zyada', 'text-amber-700')}
        </div>
        <section class="${PK.cls.card} p-4"><h2 class="font-head text-lg font-bold mb-1">Charge kaise lagta hai</h2>
          ${s.fixed ? `${row('Har command (likha ya bola hua kaam)', s.chat ? `${rs4(s.rateCmd)} + GST` : 'Free')}${row('Mic se bolna (voice → text)', s.voice ? `${rs4(s.rateVoice)} + GST` : 'Free')}${row('GST', `${esc(s.gst)}% (alag se)`)}
          <p class="text-xs text-slate-500 mt-2">Bol kar diya command = voice → text + command, dono alag katte hain. Neeche ledger mein har entry ka charge aur GST dikhta hai.</p>`
          : `${row('AI chat (likha ya bola hua command)', s.chat ? 'AI charge + GST' : 'Free')}${row('Mic se bolna (voice → text)', s.voice ? 'AI charge + GST' : 'Free')}${row('GST', `${esc(s.gst)}%`)}
          <p class="text-xs text-slate-500 mt-2">Har message ka charge uske size ke hisaab se thoda alag hota hai — neeche ledger mein har entry ka charge aur GST dikhta hai.</p>`}</section>
        <section class="${PK.cls.card} p-4"><h2 class="font-head text-lg font-bold mb-1">30 din ka hisaab</h2>
          ${row(`AI charge (${nf(U.msgs + U.voice)} calls)`, rs(U.pre))}${row(`AI Speaking (${nf(U.spk)} jawab)`, rs(U.speak))}${row('GST', rs(U.gst))}${row('Kul', rs(U.paid), true)}</section>
        ${isAdm ? `<section class="rounded-2xl border border-red-200 bg-red-50/50 p-4"><div class="font-bold">🔒 Sirf Super Admin dekh raha hai</div><div class="text-sm text-slate-600" data-own>Loading…</div>
          <button data-afedit class="${PK.cls.btnSm} bg-white border border-slate-300 mt-2">Edit switches / rates</button></section>` : ''}
        <section class="${PK.cls.card} p-3 sm:p-5 overflow-x-auto"><h2 class="font-head text-lg font-bold mb-2">Wallet ledger</h2>
          ${txErr ? `<p class="text-sm text-red-700">${esc(txErr)}</p>` : tx.length ? `<table class="w-full text-sm min-w-[640px]"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Date</th><th class="${PK.cls.th}">Type</th><th class="${PK.cls.th}">Note</th><th class="${PK.cls.th} text-right">Charge</th><th class="${PK.cls.th} text-right">GST</th><th class="${PK.cls.th} text-right">Amount</th><th class="${PK.cls.th} text-right">Balance</th></tr></thead>
            <tbody>${tx.slice(0, 80).map((t) => { const out = num(t.amount) < 0 && ['ai', 'speak'].includes(t.kind), x = out ? split(t, c) : null; return `<tr class="border-b border-slate-100"><td class="${PK.cls.td} whitespace-nowrap">${esc(tm(t.created_at))}</td><td class="${PK.cls.td}">${esc(kind(t))}</td><td class="${PK.cls.td} text-slate-600 max-w-[240px] truncate">${esc(t.note || '')}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap">${x ? rs4(x.pre) : ''}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${x ? rs4(x.gst) : ''}</td>
              <td class="${PK.cls.td} text-right whitespace-nowrap font-semibold ${num(t.amount) >= 0 ? 'text-emerald-700' : 'text-slate-800'}">${num(t.amount) >= 0 ? '+' : '−'}${rs4(Math.abs(num(t.amount)))}</td><td class="${PK.cls.td} text-right whitespace-nowrap">${rs(t.balance_after)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="text-sm text-slate-500">Abhi koi entry nahi.</p>'}
        </section>
        <p class="text-xs text-slate-500">Recharge ya rate ke sawaal: Pree Khata team se sampark kariye.</p>
      </div>`;
      if (isAdm) {
        const ed = root.querySelector('[data-afedit]'); if (ed) ed.onclick = () => rateForm(c, () => PK.show('aifee'));
        const own = root.querySelector('[data-own]');
        try {
          const us = await PK.db.all(() => PK.sb.from('pk_ai_usage').select('cost_inr,free,charged,charge_total_inr,charge_gst_pct').eq('client_id', String(c.id)).gte('created_at', s30));
          const cost = us.reduce((a, u) => a + num(u.cost_inr), 0), pre = us.filter((u) => u.charged).reduce((a, u) => a + num(u.charge_total_inr) / (1 + num(u.charge_gst_pct) / 100), 0), k = pre - cost;
          own.innerHTML = `Is shop par aapka asli Gemini kharcha (30 din): <b class="text-red-700">${rs(cost)}</b> · ${nf(us.length)} calls · charge (bina GST): ${rs(pre)} · margin: <b class="${k >= 0 ? 'text-emerald-700' : 'text-red-700'}">${rs(k)}</b>
            · ${s.fixed ? `Fixed: command ₹${esc(s.rateCmd)} (${s.chat ? 'ON' : 'OFF'}) · voice ₹${esc(s.rateVoice)} (${s.voice ? 'ON' : 'OFF'}) + GST ${esc(s.gst)}%` : `Switches: chat ${s.chat ? 'ON' : 'OFF'} · voice ${s.voice ? 'ON' : 'OFF'} · token ${s.token ? 'ON' : 'OFF'} · service ${s.service ? `₹${esc(s.rate)}` : 'OFF'}`}`;
        } catch (e) { own.innerHTML = noTbl(e) ? 'supabase/v14-upgrade.sql chalaiye.' : esc(e.message); }
      }
    },
  });

  PK.aiFee = { admin, rateForm, parts, split, sw };
})(window.PK);
