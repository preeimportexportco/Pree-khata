/* =====================================================================
   Pree Khata — ai-setup.js (v26) · Super Admin → "AI Setup keys" tab
   Choose which AI does each job for ALL shops, and keep each provider's key / model / rate:
     🎤 Speech-to-Text (voice → text)   🧠 AI brain (understanding the message → bill, payment …)
   Providers: Google Gemini, Sarvam AI, and any OpenAI-compatible service you add (+ Naya provider).
   Keys go to /api/admin and are stored locked on the server — this page only ever sees the last 4
   characters. "Test" makes one tiny real call. Failures show here and in the bell (+ email).
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (s) => PK.u.esc(s);
  const S = { data: null, tab: 'stt', test: {}, adding: false };
  const JOB = { stt: { icon: '🎤', name: 'Speech-to-Text', hint: 'voice → text (mic se bolna)' }, brain: { icon: '🧠', name: 'AI brain', hint: 'message samajhna → bill, payment, stock' } };
  const fmt = (v) => { try { return new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  const sw = (attr, on, label) => `<button type="button" ${attr} role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" class="w-12 h-7 rounded-full relative transition ${on ? 'bg-wa' : 'bg-slate-300'}"><span class="absolute top-1 ${on ? 'left-6' : 'left-1'} w-5 h-5 rounded-full bg-white shadow transition-all"></span></button>`;
  const lbl = (t, inner, extra = '') => `<label class="block ${extra}"><span class="block text-xs font-semibold text-slate-500 mb-1">${t}</span>${inner}</label>`;
  const inp = PK.cls.input;

  const live = (p, job) => p.enabled && p.usable && p.usable[job];
  const catOf = (p) => (S.data.catalog || {})[p.kind] || {};

  function kpis(d) {
    const by = (id) => (d.providers.find((p) => p.id === id) || { label: id }).label;
    return `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
      <div class="${PK.cls.card} p-4 border-t-4 !border-t-violet-500"><div class="text-sm text-slate-500">Providers</div><div class="font-head text-3xl font-bold text-violet-700">${d.providers.length}</div></div>
      <div class="${PK.cls.card} p-4 border-t-4 !border-t-violet-500"><div class="text-sm text-slate-500">Keys saved</div><div class="font-head text-3xl font-bold text-violet-700">${d.providers.filter((p) => p.has_key).length}</div></div>
      <div class="${PK.cls.card} p-4 border-t-4 !border-t-emerald-500 col-span-2 sm:col-span-1"><div class="text-sm text-slate-500">Abhi chal raha (sab shops)</div>
        <div class="text-sm mt-1">🎤 <b data-now-stt>${esc(by(d.stt))}</b></div><div class="text-sm">🧠 <b data-now-brain>${esc(by(d.brain))}</b></div>
        <div class="text-xs text-slate-500 mt-1">${d.backup ? '🛟 Fail hone par Gemini backup ON' : 'Backup OFF'}</div></div>
    </div>`;
  }
  function alertsBox(d) {
    const un = (d.alerts || []).filter((a) => !a.seen);
    if (!un.length) return '';
    const g = new Map();
    for (const a of un) { const k = `${a.provider}|${a.job}`; if (!g.has(k)) g.set(k, { ...a, n: 0 }); g.get(k).n++; }
    const name = (id) => (d.providers.find((p) => p.id === id) || { label: id }).label;
    return `<div class="rounded-2xl border-2 border-red-300 bg-red-50 p-4" data-ai-alerts>
      <div class="flex flex-wrap items-center gap-2"><b class="text-red-800">⚠ ${un.length} baar AI fail hua</b><span class="text-xs text-red-700">(pichhle dinon mein)</span>
        <button type="button" data-alerts-seen class="${PK.cls.btnSm} bg-white border border-red-300 text-red-700 ml-auto">Dekh liya</button></div>
      <ul class="mt-2 space-y-1 text-sm text-red-900">${[...g.values()].slice(0, 6).map((a) => `<li>• <b>${esc(name(a.provider))}</b> — ${esc(JOB[a.job] ? JOB[a.job].name : a.job)} · ${a.n}× · last ${esc(fmt(a.at))}${a.backup_used ? ' · <span class="text-emerald-700">Gemini backup se kaam chala</span>' : ''}<div class="text-xs text-red-700 pl-3 break-words">${esc(a.error)}</div></li>`).join('')}</ul>
    </div>`;
  }
  function chooser(d) {
    const opts = (job) => d.providers.map((p) => `<option value="${esc(p.id)}" ${d[job] === p.id ? 'selected' : ''} ${live(p, job) ? '' : 'disabled'}>${esc(p.label)}${live(p, job) ? '' : p.has_key ? ' (band / adhoora)' : ' (key nahi)'}</option>`).join('');
    return `<section class="${PK.cls.card} p-4 sm:p-5" data-chooser>
      <h3 class="font-head text-lg font-bold">Kaunsa AI kaunsa kaam karega? <span class="text-sm font-normal text-slate-500">— sab shops ke liye</span></h3>
      <div class="grid sm:grid-cols-2 gap-3 mt-3">
        ${lbl(`🎤 Speech-to-Text <span class="font-normal">(voice → text)</span>`, `<select name="stt" class="${inp}">${opts('stt')}</select>`)}
        ${lbl(`🧠 AI brain <span class="font-normal">(samajh kar bill / payment banana)</span>`, `<select name="brain" class="${inp}">${opts('brain')}</select>`)}
      </div>
      <div class="flex flex-wrap items-center gap-3 mt-3">
        ${sw('data-backup', d.backup, 'Gemini backup')}<span class="text-sm"><b>Fail ho to Gemini se kaam chalao</b> <span class="text-slate-500">(backup — shop ka kaam nahi rukta, aapko notification aati hai)</span></span>
        <button type="button" data-choose-save class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark ml-auto">Save choice</button>
      </div>
      <p class="text-xs text-slate-500 mt-2">Sirf wahi provider chun sakte hain jiski key save hai aur Enabled ON hai. Badlav ~30 second mein sab shops par lag jata hai. Fail hone par 🔔 bell + protected emails par email (ghante mein ek baar).${d.updated_by ? ` · Last change: ${esc(d.updated_by)}, ${esc(fmt(d.updated_at))}` : ''}</p>
    </section>`;
  }
  function tabs(d) {
    const n = (job) => `${d.providers.filter((p) => live(p, job)).length}/${d.providers.length} live`;
    return `<div class="flex flex-wrap gap-2" role="tablist">${['stt', 'brain'].map((j) => `<button type="button" role="tab" data-ai-tab="${j}" aria-selected="${S.tab === j}" class="rounded-full px-4 min-h-[42px] text-sm font-semibold border ${S.tab === j ? 'bg-wa text-white border-wa' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}">${JOB[j].icon} ${JOB[j].name} <span class="${S.tab === j ? 'text-blue-100' : 'text-violet-600'} ml-1">${n(j)}</span></button>`).join('')}</div>`;
  }
  function card(p, job, d) {
    const c = catOf(p), chosen = d[job] === p.id, t = S.test[`${p.id}|${job}`];
    const models = (c.models || {})[job];
    const keyPh = p.key_source === 'env' ? `Vercel GEMINI_API_KEY chal rahi hai (…${p.key_tail}) — nayi key daal sakte hain` : p.has_key ? `•••••••• ${p.key_tail} (set — khali chhodo to wahi rahegi)` : 'API key yahan paste kariye';
    const model = models
      ? `<select data-f="model" class="${inp}">${models.map(([v, l]) => `<option value="${esc(v)}" ${(job === 'stt' ? p.stt_model : p.brain_model) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
      : `<input data-f="model" class="${inp} font-mono" value="${esc(job === 'stt' ? p.stt_model || '' : p.brain_model || '')}" placeholder="${job === 'stt' ? 'whisper-1 / whisper-large-v3' : 'gpt-4.1-mini / llama-3.3-70b-versatile'}" autocomplete="off" spellcheck="false">`;
    const price = p.kind === 'gemini' ? `<p class="text-xs text-slate-500">${esc(c.priceNote || '')}</p>`
      : job === 'stt' ? `<div class="grid grid-cols-2 gap-2">${lbl('₹ per minute audio', `<input data-f="price_min" type="number" step="any" min="0" class="${inp}" value="${esc(p.price.min)}">`)}</div>`
        : `<div class="grid grid-cols-3 gap-2">${lbl('₹ / 1M input', `<input data-f="price_in" type="number" step="any" min="0" class="${inp}" value="${esc(p.price.in)}">`)}${lbl('₹ / 1M cached', `<input data-f="price_cache" type="number" step="any" min="0" class="${inp}" value="${esc(p.price.cache)}">`)}${lbl('₹ / 1M output', `<input data-f="price_out" type="number" step="any" min="0" class="${inp}" value="${esc(p.price.out)}">`)}</div>`;
    return `<article class="${PK.cls.card} p-4 sm:p-5 ${chosen ? 'ring-2 ring-emerald-400' : ''}" data-pcard="${esc(p.id)}" data-job="${job}">
      <div class="flex flex-wrap items-center gap-2">
        <h4 class="font-head text-lg font-bold mr-1">${esc(p.label)}</h4>
        ${p.enabled ? PK.badge('blue', 'enabled') : PK.badge('gray', 'disabled')}
        ${chosen ? PK.badge('green', '✓ Abhi chal raha') : ''}
        ${p.has_key ? PK.badge('green', p.key_source === 'env' ? 'Vercel key' : 'Key saved') : PK.badge('amber', 'Key nahi')}
        ${p.last_error ? `<span class="text-xs text-red-700">⚠ ${esc(fmt(p.last_error_at))}: ${esc(String(p.last_error).slice(0, 90))}</span>` : p.last_ok_at ? `<span class="text-xs text-emerald-700">✓ chala ${esc(fmt(p.last_ok_at))}</span>` : ''}
      </div>
      <p class="text-sm text-slate-600 mt-1">${esc(c.blurb || '')}</p>
      <details class="mt-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2"><summary class="cursor-pointer text-sm font-semibold">API key kaise milegi (steps)</summary>
        <ol class="list-decimal pl-5 text-sm text-slate-700 mt-1 space-y-0.5">${(c.steps || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
        ${c.keyUrl ? `<a href="${esc(c.keyUrl)}" target="_blank" rel="noopener" class="text-sm text-wa font-semibold underline">${esc(c.keyUrl.replace(/^https:\/\//, ''))} ↗</a>` : ''}
        ${c.examples ? `<div class="text-xs text-slate-500 mt-1">Misaal: ${c.examples.map(([b, m, w]) => `<code>${esc(b)}</code> · brain <code>${esc(m)}</code> · voice <code>${esc(w)}</code>`).join('<br>')}</div>` : ''}
      </details>
      ${p.kind === 'openai' ? `<div class="grid sm:grid-cols-2 gap-3 mt-3">${lbl('Naam', `<input data-f="label" class="${inp}" value="${esc(p.label)}" maxlength="40">`)}${lbl('Base URL', `<input data-f="base_url" class="${inp} font-mono" value="${esc(p.base_url || '')}" placeholder="https://api.openai.com/v1" autocomplete="off" spellcheck="false">`)}</div>` : ''}
      <div class="grid sm:grid-cols-2 gap-3 mt-3">
        <div>${lbl('API Key', `<input data-f="api_key" type="password" class="${inp} font-mono" placeholder="${esc(keyPh)}" autocomplete="new-password" spellcheck="false">`)}
          ${p.has_key && p.key_source !== 'env' ? `<label class="flex items-center gap-2 text-xs text-slate-600 mt-1"><input data-f="clear_key" type="checkbox"> Saved key hatao${p.id === 'gemini' ? ' (phir Vercel wali chalegi)' : ''}</label>` : ''}</div>
        ${lbl(`Model <span class="font-normal">(${job === 'stt' ? 'voice → text' : 'brain'})</span>`, model)}
      </div>
      ${p.kind === 'sarvam' && job === 'stt' ? `<div class="mt-3">${lbl('Text kis likhawat mein aaye', `<select data-f="stt_mode" class="${inp}">${(c.modes || []).map(([v, l]) => `<option value="${esc(v)}" ${p.stt_mode === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}</div>` : ''}
      <details class="mt-3"><summary class="cursor-pointer text-sm font-semibold text-slate-600">Rate (₹) — AI Fee report isi se banta hai</summary><div class="mt-2">${price}${c.priceNote && p.kind !== 'gemini' ? `<p class="text-xs text-slate-500 mt-1">${esc(c.priceNote)}</p>` : ''}</div></details>
      <div class="flex flex-wrap items-center gap-3 mt-3 pt-3 border-t border-slate-200">
        ${sw('data-f="enabled"', p.enabled, `${p.label} enabled`)}<span class="text-sm font-semibold">Enabled</span>
        <button type="button" data-psave class="${PK.cls.btn} bg-violet-600 text-white hover:bg-violet-700 ml-auto min-w-[110px]">Save</button>
      </div>
      <div class="flex flex-wrap items-center gap-2 mt-2">
        <button type="button" data-ptest class="${PK.cls.btnSm} bg-white border border-slate-300">▶ Test ${esc(p.id === 'gemini' ? 'Gemini' : p.id === 'sarvam' ? 'Sarvam' : p.label)}</button>
        ${p.kind === 'openai' ? `<button type="button" data-pdel class="${PK.cls.btnSm} bg-white border border-red-200 text-red-700">Hatao</button>` : ''}
        <span class="text-sm ${t ? (t.ok ? (t.good === false ? 'text-amber-700' : 'text-emerald-700') : 'text-red-700') : 'text-slate-500'}" data-ptest-out>${t ? esc(t.text) : 'Pehle Save kariye, phir Test — ek chhoti asli call jaati hai.'}</span>
      </div>
    </article>`;
  }
  function addCard() {
    if (!S.adding) return `<button type="button" data-add class="${PK.cls.btn} w-full bg-white border-2 border-dashed border-slate-300 text-slate-700 hover:bg-slate-50">+ Naya provider jodo (OpenAI, Groq, DeepSeek … OpenAI-compatible)</button>`;
    const c = S.data.catalog.openai;
    return `<article class="${PK.cls.card} p-4 sm:p-5 ring-2 ring-violet-300" data-newcard>
      <h4 class="font-head text-lg font-bold">Naya provider (OpenAI-compatible)</h4>
      <p class="text-sm text-slate-600">${esc(c.blurb)}</p>
      <div class="text-xs text-slate-500 mt-1">Misaal: ${c.examples.map(([b, m, w]) => `<button type="button" data-ex="${esc(b)}|${esc(m)}|${esc(w)}" class="underline text-wa mr-2">${esc(b.replace(/^https:\/\//, ''))}</button>`).join('')}</div>
      <div class="grid sm:grid-cols-2 gap-3 mt-3">
        ${lbl('Naam', `<input data-n="label" class="${inp}" maxlength="40" placeholder="Groq">`)}
        ${lbl('Base URL', `<input data-n="base_url" class="${inp} font-mono" placeholder="https://api.groq.com/openai/v1" autocomplete="off" spellcheck="false">`)}
        ${lbl('API Key', `<input data-n="api_key" type="password" class="${inp} font-mono" autocomplete="new-password" spellcheck="false">`)}
        ${lbl('🧠 Brain model (khali = brain nahi)', `<input data-n="brain_model" class="${inp} font-mono" placeholder="llama-3.3-70b-versatile" autocomplete="off" spellcheck="false">`)}
        ${lbl('🎤 Voice model (khali = voice nahi)', `<input data-n="stt_model" class="${inp} font-mono" placeholder="whisper-large-v3" autocomplete="off" spellcheck="false">`)}
        <div class="grid grid-cols-3 gap-2">${lbl('₹/1M in', `<input data-n="price_in" type="number" step="any" min="0" class="${inp}">`)}${lbl('₹/1M out', `<input data-n="price_out" type="number" step="any" min="0" class="${inp}">`)}${lbl('₹/min voice', `<input data-n="price_min" type="number" step="any" min="0" class="${inp}">`)}</div>
      </div>
      <p data-nerr class="text-sm text-red-700 mt-2 hidden"></p>
      <div class="flex gap-2 mt-3"><button type="button" data-nsave class="${PK.cls.btn} bg-violet-600 text-white hover:bg-violet-700">Save provider</button><button type="button" data-ncancel class="${PK.cls.btn} bg-slate-100">Cancel</button></div>
    </article>`;
  }

  async function load(box) {
    try { S.data = await PK.api('admin', { action: 'ai_setup_get' }); }
    catch (e) { box.innerHTML = `<p class="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">${esc(e.message)}</p>`; return false; }
    return true;
  }
  function draw(box) {
    const d = S.data;
    const list = d.providers;
    box.innerHTML = `<div class="space-y-4" data-ai-setup>
      ${!d.ready ? `<p class="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-xl p-3">Pehle Supabase mein <b>supabase/v20-upgrade.sql</b> chalaiye — tab tak sab Gemini par chal raha hai (keys save nahi hongi).</p>` : ''}
      ${kpis(d)}${alertsBox(d)}${chooser(d)}${tabs(d)}
      <h3 class="font-head text-lg font-bold">${JOB[S.tab].icon} ${JOB[S.tab].name} <span class="text-sm font-normal text-slate-500">— ${JOB[S.tab].hint}</span></h3>
      <div class="space-y-3">${list.map((p) => card(p, S.tab, d)).join('')}</div>
      ${addCard()}
    </div>`;
  }
  async function mount(box) {
    if (!box || !PK.isAdmin()) return;
    box.innerHTML = '<div class="text-slate-400 py-6 text-center">Loading…</div>';
    if (!(await load(box))) return;
    draw(box);
    const again = async () => { if (await load(box)) draw(box); };
    if (box.dataset.wired) return;
    box.dataset.wired = '1';
    box.addEventListener('click', async (e) => {
      const t = e.target;
      const swb = t.closest('button[role=switch]');
      if (swb) { const on = swb.getAttribute('aria-checked') !== 'true'; swb.setAttribute('aria-checked', String(on)); swb.className = swb.className.replace(on ? 'bg-slate-300' : 'bg-wa', on ? 'bg-wa' : 'bg-slate-300'); const k = swb.firstElementChild; k.className = k.className.replace(on ? 'left-1' : 'left-6', on ? 'left-6' : 'left-1'); return; }
      const tab = t.closest('[data-ai-tab]'); if (tab) { S.tab = tab.dataset.aiTab; draw(box); return; }
      if (t.closest('[data-alerts-seen]')) { try { await PK.api('admin', { action: 'ai_alerts', seen: true }); if (PK.refreshNotes) PK.refreshNotes(); } catch (x) { /* ignore */ } return again(); }
      if (t.closest('[data-choose-save]')) {
        const c = box.querySelector('[data-chooser]'), b = t.closest('button'); b.disabled = true;
        try {
          await PK.api('admin', { action: 'ai_setup_choose', stt: c.querySelector('[name=stt]').value, brain: c.querySelector('[name=brain]').value, backup: c.querySelector('[data-backup]').getAttribute('aria-checked') === 'true' });
          PK.toast('AI choice save ho gayi — sab shops par lag gayi'); return again();
        } catch (x) { PK.toast(x.message, 'error'); b.disabled = false; return; }
      }
      const pc = t.closest('[data-pcard]');
      if (pc && t.closest('[data-psave]')) {
        const id = pc.dataset.pcard, job = pc.dataset.job, f = (k) => pc.querySelector(`[data-f="${k}"]`), b = t.closest('button');
        const body = { action: 'ai_setup_save', provider: id, enabled: f('enabled').getAttribute('aria-checked') === 'true' };
        if (f('api_key').value.trim()) body.api_key = f('api_key').value.trim();
        if (f('clear_key') && f('clear_key').checked) body.clear_key = true;
        body[job === 'stt' ? 'stt_model' : 'brain_model'] = f('model').value.trim();
        if (f('stt_mode')) body.stt_mode = f('stt_mode').value;
        if (f('label')) { body.label = f('label').value; body.base_url = f('base_url').value; }
        for (const k of ['price_in', 'price_cache', 'price_out', 'price_min']) if (f(k)) body[k] = f(k).value;
        b.disabled = true;
        try { await PK.api('admin', body); PK.toast(`${id === 'gemini' ? 'Gemini' : id === 'sarvam' ? 'Sarvam' : 'Provider'} save ho gaya`); delete S.test[`${id}|${job}`]; return again(); }
        catch (x) { PK.toast(x.message, 'error'); b.disabled = false; return; }
      }
      if (pc && t.closest('[data-ptest]')) {
        const id = pc.dataset.pcard, job = pc.dataset.job, out = pc.querySelector('[data-ptest-out]'), b = t.closest('button');
        if (pc.querySelector('[data-f="api_key"]').value.trim()) { out.textContent = 'Nayi key pehle Save kariye, phir Test.'; out.className = 'text-sm text-amber-700'; return; }
        b.disabled = true; out.textContent = 'Test ho raha hai…'; out.className = 'text-sm text-slate-500';
        try {
          const r = await PK.api('admin', { action: 'ai_setup_test', provider: id, job });
          S.test[`${id}|${job}`] = { ok: r.ok, good: r.good, text: r.ok ? `${r.good === false ? '⚠' : '✓'} ${r.detail} · ${r.model || ''} · ${r.ms} ms` : `✗ ${r.error}` };
        } catch (x) { S.test[`${id}|${job}`] = { ok: false, text: `✗ ${x.message}` }; }
        return again();
      }
      if (pc && t.closest('[data-pdel]')) {
        const p = S.data.providers.find((x) => x.id === pc.dataset.pcard);
        if (!(await PK.confirm({ title: `${p ? p.label : 'Provider'} hatana hai?`, html: 'Iski key bhi hat jayegi. Agar yeh kisi kaam ke liye chuna tha to woh kaam Gemini par aa jayega.', okLabel: 'Hatao' }))) return;
        try { await PK.api('admin', { action: 'ai_setup_delete', provider: pc.dataset.pcard }); PK.toast('Provider hata diya'); return again(); } catch (x) { PK.toast(x.message, 'error'); return; }
      }
      if (t.closest('[data-add]')) { S.adding = true; draw(box); return; }
      if (t.closest('[data-ncancel]')) { S.adding = false; draw(box); return; }
      const ex = t.closest('[data-ex]');
      if (ex) { const [b, m, w] = ex.dataset.ex.split('|'); const n = box.querySelector('[data-newcard]'); n.querySelector('[data-n=base_url]').value = b; n.querySelector('[data-n=brain_model]').value = m; n.querySelector('[data-n=stt_model]').value = w; if (!n.querySelector('[data-n=label]').value) n.querySelector('[data-n=label]').value = /groq/.test(b) ? 'Groq' : /openai/.test(b) ? 'OpenAI' : ''; return; }
      if (t.closest('[data-nsave]')) {
        const n = box.querySelector('[data-newcard]'), v = (k) => n.querySelector(`[data-n=${k}]`).value.trim(), er = n.querySelector('[data-nerr]'), b = t.closest('button');
        b.disabled = true; er.classList.add('hidden');
        try {
          await PK.api('admin', { action: 'ai_setup_save', provider: 'new', label: v('label'), base_url: v('base_url'), api_key: v('api_key'), brain_model: v('brain_model'), stt_model: v('stt_model'), price_in: v('price_in'), price_out: v('price_out'), price_min: v('price_min') });
          S.adding = false; PK.toast('Naya provider save ho gaya — ab Test kariye'); return again();
        } catch (x) { er.textContent = x.message; er.classList.remove('hidden'); b.disabled = false; return; }
      }
    });
  }
  PK.aiSetup = { mount };
})(window.PK);
