/* =====================================================================
   Pree Khata — appearance.js   (SUPER ADMIN ONLY — loaded only after an admin logs in)
   8 preset themes · custom colour picker · import .json / .css · export · reset
   5 preset fonts · Google Fonts URL · upload .ttf/.otf/.woff/.woff2
   Saved globally in public.app_settings.appearance (applies to every user + login page).
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc } = PK.u;
  const T = () => PK.theme;
  const MAX_FONT = 1024 * 1024;   // 1 MB
  const MAX_CSS = 60000;
  let draft = null;              // unsaved appearance being previewed

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const colorsOf = (a) => (a.theme === 'custom' ? a.custom : T().THEMES[a.theme]) || T().THEMES.ocean;

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const readFile = (file, as) => new Promise((res, rej) => { const r = new FileReader(); r.onerror = () => rej(new Error('File padh nahi paye')); r.onload = () => res(r.result); as === 'url' ? r.readAsDataURL(file) : r.readAsText(file); });

  PK.register('appearance', {
    adminOnly: true,
    async render(root) {
      if (!PK.isAdmin()) { root.innerHTML = ''; return; }
      draft = clone(T().normalize(PK.state.appearance || T().current));
      draw(root);
    },
  });

  function draw(root) {
    const a = draft, TH = T().THEMES, cur = colorsOf(a);
    const swatch = (t) => `<span class="flex -space-x-1">${[t.primary, t.sidebar, t.bg, t.text].map((c) => `<span class="w-5 h-5 rounded-full border border-black/10" style="background:${c}"></span>`).join('')}</span>`;
    root.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-wrap items-end justify-between gap-2">
          <div><h1 class="font-head text-3xl font-extrabold leading-none">Appearance</h1>
            <p class="text-sm text-slate-500 mt-1">Sirf Super Admin · poore portal (sab clients, staff aur login page) par lagta hai</p></div>
          <div class="flex gap-2 flex-wrap">
            <button id="ap-reset" class="${PK.cls.btn} bg-white border border-slate-300">Reset to default</button>
            <button id="ap-save" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">Save for everyone</button>
          </div>
        </div>
        <p id="ap-dirty" class="hidden text-sm font-semibold text-amber-700">Preview chal raha hai — "Save for everyone" dabane tak sirf aapko dikh raha hai.</p>

        <section class="${PK.cls.card} p-4 sm:p-5">
          <h2 class="font-head text-lg font-bold mb-3">Themes</h2>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
            ${Object.entries(TH).map(([k, t]) => `<button data-theme="${k}" class="text-left rounded-2xl border-2 p-3 transition ${a.theme === k ? 'border-wa ring-2 ring-wa/30' : 'border-slate-200 hover:border-slate-300'}" style="background:${t.bg}">
                <div class="rounded-xl p-2 mb-2 flex items-center gap-2" style="background:${t.sidebar};color:${t.text}"><span class="w-6 h-6 rounded-lg" style="background:${t.primary}"></span><span class="text-xs font-bold">Pree Khata</span></div>
                <div class="h-8 rounded-lg mb-2" style="background:linear-gradient(135deg,${t.primaryDark},${t.primary})"></div>
                <div class="flex items-center justify-between gap-2"><span class="text-sm font-bold" style="color:${t.text}">${esc(t.name)}</span>${swatch(t)}</div>
              </button>`).join('')}
          </div>
        </section>

        <section class="${PK.cls.card} p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 class="font-head text-lg font-bold">Custom colours ${a.theme === 'custom' ? PK.badge('blue', 'Active') : ''}</h2>
            <div class="flex gap-2 flex-wrap">
              <label class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 cursor-pointer">Import .json / .css<input id="ap-import" type="file" accept=".json,.css,application/json,text/css" class="hidden"></label>
              <button id="ap-export" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Export theme (.json)</button>
            </div>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
            ${[['primary', 'Primary accent'], ['bg', 'Background'], ['sidebar', 'Sidebar'], ['card', 'Card'], ['text', 'Text']].map(([k, l]) => `
              <label class="block rounded-xl border border-slate-200 p-3"><span class="block text-xs font-semibold text-slate-500 mb-2">${l}</span>
                <span class="flex items-center gap-2"><input type="color" data-color="${k}" value="${esc(cur[k])}" class="w-10 h-10 rounded-lg border-0 bg-transparent cursor-pointer"><input data-hex="${k}" value="${esc(cur[k])}" maxlength="7" class="w-full h-9 px-2 rounded-lg border border-slate-300 font-mono text-sm"></span></label>`).join('')}
          </div>
          <p class="text-xs text-slate-500 mt-2">Koi bhi rang badalte hi "Custom" theme ban jata hai. Dark background par portal apne aap dark mode mein chala jata hai.</p>
          <details class="mt-4" ${a.css ? 'open' : ''}><summary class="cursor-pointer text-sm font-semibold text-wa-dark">Custom CSS (advanced)</summary>
            <textarea id="ap-css" rows="6" class="mt-2 w-full rounded-xl border border-slate-300 p-3 font-mono text-xs" placeholder=".nav-item { border-radius: 999px; }">${esc(a.css || '')}</textarea>
            <div class="flex gap-2 mt-2"><button id="ap-css-apply" class="${PK.cls.btnSm} bg-slate-100">Preview CSS</button><button id="ap-css-clear" class="${PK.cls.btnSm} bg-red-50 text-red-700">Clear CSS</button></div>
          </details>
        </section>

        <section class="${PK.cls.card} p-4 sm:p-5">
          <h2 class="font-head text-lg font-bold mb-3">Font</h2>
          <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
            ${Object.keys(T().FONTS).map((f) => `<button data-font="${esc(f)}" class="rounded-2xl border-2 p-3 text-left ${a.font.type === 'preset' && a.font.family === f ? 'border-wa ring-2 ring-wa/30' : 'border-slate-200 hover:border-slate-300'}">
                <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${T().FONTS[f]}&display=swap">
                <div class="text-2xl" style="font-family:'${esc(f)}'">Aa 123</div><div class="text-xs font-semibold text-slate-500 mt-1">${esc(f)}</div></button>`).join('')}
          </div>
          <div class="grid md:grid-cols-2 gap-4 mt-4">
            <div class="rounded-2xl border border-slate-200 p-3 space-y-2 ${a.font.type === 'google' ? 'ring-2 ring-wa/30' : ''}">
              <div class="text-sm font-bold">Google Fonts URL</div>
              <input id="ap-gurl" class="${PK.cls.input}" placeholder="https://fonts.googleapis.com/css2?family=Baloo+2:wght@400;700" value="${esc(a.font.type === 'google' ? a.font.url : '')}">
              <input id="ap-gfam" class="${PK.cls.input}" placeholder="Font family, e.g. Baloo 2" value="${esc(a.font.type === 'google' ? a.font.family : '')}">
              <button id="ap-guse" class="${PK.cls.btnSm} bg-slate-100">Use this font</button>
            </div>
            <div class="rounded-2xl border border-slate-200 p-3 space-y-2 ${a.font.type === 'upload' ? 'ring-2 ring-wa/30' : ''}">
              <div class="text-sm font-bold">Upload font file <span class="font-normal text-slate-500">(.ttf .otf .woff .woff2 · max 1 MB)</span></div>
              <input id="ap-ffile" type="file" accept=".ttf,.otf,.woff,.woff2" class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-blue-50 file:px-4 file:py-2.5 file:font-semibold file:text-wa-dark">
              <input id="ap-ffam" class="${PK.cls.input}" placeholder="Name for this font, e.g. My Brand Font" value="${esc(a.font.type === 'upload' ? a.font.family : '')}">
              ${a.font.type === 'upload' ? `<div class="text-xs text-slate-500">Current: <b>${esc(a.font.family)}</b> (${esc(a.font.format || '')})</div>` : ''}
            </div>
          </div>
          <p id="ap-ferr" class="text-sm text-red-700 hidden mt-2"></p>
        </section>

        <section class="${PK.cls.card} p-4 sm:p-5">
          <h2 class="font-head text-lg font-bold mb-3">Preview</h2>
          <div class="grid md:grid-cols-3 gap-3 items-start">
            <div class="hero rounded-2xl p-4"><div class="text-sm opacity-80">Aaj</div><div class="font-head text-xl font-extrabold">Aapki Dukaan</div><span class="inline-block mt-2 px-2 py-0.5 rounded-full text-xs font-bold bg-white/20">GST ON</span></div>
            <div class="rounded-2xl p-4 bg-blue-50"><div class="text-sm font-semibold text-slate-600">Aaj ki Bikri</div><div class="font-head text-2xl font-extrabold">₹12,480</div><div class="text-xs text-slate-500">8 bill aaj</div></div>
            <div class="space-y-2"><button class="${PK.cls.btn} w-full bg-wa text-white">Primary button</button><input class="${PK.cls.input}" placeholder="Input field"><div class="flex gap-2">${PK.badge('green', 'Paid')}${PK.badge('red', 'Udhaar')}${PK.badge('blue', 'Partial')}</div></div>
          </div>
        </section>
      </div>`;

    const $ = (s) => root.querySelector(s);
    const preview = () => { T().apply(draft, { cache: false }); $('#ap-dirty').classList.remove('hidden'); };
    const redraw = () => { preview(); draw(root); $('#ap-dirty').classList.remove('hidden'); };

    root.querySelectorAll('[data-theme]').forEach((b) => (b.onclick = () => { draft.theme = b.dataset.theme; redraw(); }));
    const setColor = (k, v) => {
      if (!T().okHex(v)) return;
      const base = clone(colorsOf(draft));
      draft.custom = { primary: base.primary, bg: base.bg, sidebar: base.sidebar, card: base.card, text: base.text, ...(draft.theme === 'custom' ? draft.custom : {}), [k]: v.toLowerCase() };
      draft.theme = 'custom';
      root.querySelector(`[data-color="${k}"]`).value = v; root.querySelector(`[data-hex="${k}"]`).value = v;
      preview();
    };
    root.querySelectorAll('[data-color]').forEach((i) => (i.oninput = () => setColor(i.dataset.color, i.value)));
    root.querySelectorAll('[data-hex]').forEach((i) => (i.onchange = () => { const v = i.value.trim().startsWith('#') ? i.value.trim() : '#' + i.value.trim(); if (T().okHex(v)) setColor(i.dataset.hex, v); else PK.toast('Rang #RRGGBB format mein likhiye', 'warn'); }));

    $('#ap-css-apply').onclick = () => { draft.css = $('#ap-css').value.slice(0, MAX_CSS); preview(); };
    $('#ap-css-clear').onclick = () => { draft.css = ''; $('#ap-css').value = ''; preview(); };

    root.querySelectorAll('[data-font]').forEach((b) => (b.onclick = () => { draft.font = { type: 'preset', family: b.dataset.font }; redraw(); }));
    const ferr = (t) => { const e = $('#ap-ferr'); e.textContent = t; e.classList.toggle('hidden', !t); };
    $('#ap-guse').onclick = () => {
      const url = $('#ap-gurl').value.trim(), fam = $('#ap-gfam').value.trim();
      if (!/^https:\/\/fonts\.googleapis\.com\/css2?\?/i.test(url)) return ferr('URL https://fonts.googleapis.com/css2?family=… jaisa hona chahiye');
      if (!fam) return ferr('Font family ka naam likhiye (jaise "Baloo 2")');
      ferr(''); draft.font = { type: 'google', url, family: fam }; redraw();
    };
    $('#ap-ffile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!['ttf', 'otf', 'woff', 'woff2'].includes(ext)) return ferr('Sirf .ttf .otf .woff .woff2 file');
      if (file.size > MAX_FONT) return ferr('Font file 1 MB se chhoti honi chahiye (woff2 sabse chhota hota hai)');
      const fam = ($('#ap-ffam').value.trim() || file.name.replace(/\.[^.]+$/, '')).replace(/[^\w \-]/g, '').slice(0, 60);
      let data = await readFile(file, 'url');
      data = data.replace(/^data:[^;]*;/, `data:font/${ext};`);
      ferr(''); draft.font = { type: 'upload', family: fam, format: ext, data }; redraw();
    };

    $('#ap-import').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const text = await readFile(file, 'text');
        if (/\.css$/i.test(file.name)) { draft.css = text.slice(0, MAX_CSS); PK.toast('CSS import ho gaya — preview dekhiye'); return redraw(); }
        const j = JSON.parse(text);
        const c = j.colors || j.custom || j;
        if (j.theme && T().THEMES[j.theme] && !j.colors && !j.custom) draft.theme = j.theme;
        else {
          const pick = { primary: c.primary, bg: c.bg || c.background, sidebar: c.sidebar, card: c.card, text: c.text };
          if (!Object.values(pick).every((v) => T().okHex(v))) throw new Error('JSON mein primary, bg/background, sidebar, card, text (#RRGGBB) chahiye');
          draft.theme = 'custom'; draft.custom = Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, v.toLowerCase()]));
        }
        if (j.font && j.font.type && j.font.family) draft.font = j.font;
        if (typeof j.css === 'string') draft.css = j.css.slice(0, MAX_CSS);
        PK.toast('Theme import ho gaya — preview dekhiye'); redraw();
      } catch (x) { PK.toast(`Import fail: ${x.message}`, 'error'); }
    };
    $('#ap-export').onclick = () => {
      const c = colorsOf(draft);
      const out = { name: draft.theme === 'custom' ? 'Custom' : c.name, theme: draft.theme, colors: { primary: c.primary, bg: c.bg, sidebar: c.sidebar, card: c.card, text: c.text },
        font: draft.font.type === 'upload' ? { type: 'preset', family: 'Plus Jakarta Sans', note: 'uploaded fonts are not exported' } : draft.font, css: draft.css || '' };
      download('pree-khata-theme.json', JSON.stringify(out, null, 2), 'application/json');
    };
    $('#ap-reset').onclick = async () => {
      if (!(await PK.confirm({ title: 'Reset appearance?', html: 'Ocean Blue theme aur Plus Jakarta Sans font wapas aa jayenge, custom CSS hat jayega. Save karne par sab par lagega.', okLabel: 'Reset', danger: false }))) return;
      draft = clone(T().DEFAULT); redraw();
    };
    $('#ap-save').onclick = async (e) => {
      e.target.disabled = true;
      try {
        const appearance = T().normalize(draft);
        const rows = await PK.db.run(PK.sb.from('app_settings').update({ appearance, updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
        if (!rows.length) throw new Error('Save blocked — run supabase/setup.sql (v4) first');
        PK.state.appearance = appearance; T().apply(appearance);
        $('#ap-dirty').classList.add('hidden'); PK.toast('Appearance sab ke liye save ho gaya');
      } catch (x) { PK.toast(x.message, 'error'); }
      e.target.disabled = false;
    };
  }

  // leaving the page without saving → go back to the saved look
  PK.on('view:changed', (name) => { if (name !== 'appearance' && draft) { draft = null; T().apply(PK.state.appearance || {}); } });
})(window.PK);
