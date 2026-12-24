/* =====================================================================
   Pree Khata — pw-manager.js (v19) · Super Admin → "Password Manager" tab
   Every shop OWNER and STAFF login: User ID + password (👁 show / copy), who set it and when,
   "Naya password banao" (auto or own). Passwords come only from /api/admin (server opens the
   locked copy; every view is recorded). Logins made before v19 show "Naya password banao" —
   Supabase keeps only a one-way hash of old passwords, nobody can read those.
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (s) => PK.u.esc(s);
  const F = { q: '', role: 'all', shop: 'all' };
  const shown = new Map();   // user_id → password (cleared after 60 s)
  const fmt = (v) => { try { return new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  const copy = async (t, what) => { try { await navigator.clipboard.writeText(t); PK.toast(`${what} copy ho gaya`); } catch (e) { PK.toast('Copy nahi hua — haath se select kariye', 'warn'); } };
  const EYE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17.9 17.9A10 10 0 0 1 12 20C5 20 1 12 1 12a18 18 0 0 1 5-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22"/></svg>';
  const COPY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

  async function mount(box) {
    if (!box || !PK.isAdmin()) return;
    box.innerHTML = '<div class="text-slate-400 py-6 text-center">Loading…</div>';
    let list = [];
    try { list = (await PK.api('admin', { action: 'vault_list' })).logins || []; }
    catch (e) { box.innerHTML = `<p class="text-sm ${/v16-upgrade/.test(e.message) ? 'text-amber-900 bg-amber-50 border border-amber-300' : 'text-red-700 bg-red-50 border border-red-200'} rounded-xl px-3 py-2">${esc(e.message)}</p>`; return; }
    const shops = [...new Map(list.map((l) => [String(l.client_id), l.business_name || '—'])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const again = () => draw();
    function draw() {
      const q = F.q.trim().toLowerCase();
      const rows = list.filter((l) => (F.role === 'all' || l.role === F.role) && (F.shop === 'all' || String(l.client_id) === F.shop)
        && (!q || `${l.business_name} ${l.owner_name} ${l.display_name} ${l.login_id}`.toLowerCase().includes(q)))
        .sort((a, b) => (a.business_name || '').localeCompare(b.business_name || '') || (a.role === b.role ? String(a.login_id).localeCompare(String(b.login_id)) : a.role === 'client' ? -1 : 1));
      const saved = list.filter((l) => l.saved).length;
      const td = PK.cls.td, th = (t, c = '') => `<th class="${PK.cls.th} ${c}">${t}</th>`;
      box.innerHTML = `<div class="space-y-3">
        <div class="rounded-2xl border border-red-200 bg-red-50/50 p-3 text-sm"><b>🔒 Sirf Super Admin.</b> ${list.length} logins · ${saved} ka password save hai.
          <span class="text-slate-600">Purane logins (is update se pehle bane) ka password koi nahi dekh sakta — wahan <b>Naya password banao</b> dabaiye, phir woh yahan dikhega. Har "👁" ka record rehta hai.</span></div>
        <div class="flex flex-wrap gap-2">
          <input data-pw="q" class="${PK.cls.input} !h-10 flex-1 min-w-[180px]" placeholder="Search shop, naam, User ID…" value="${esc(F.q)}">
          <select data-pw="shop" class="${PK.cls.input} !h-10 !w-auto"><option value="all">Sab shops</option>${shops.map(([id, n]) => `<option value="${esc(id)}" ${F.shop === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
          <select data-pw="role" class="${PK.cls.input} !h-10 !w-auto">${[['all', 'Owner + Staff'], ['client', 'Owner'], ['staff', 'Staff']].map(([v, l]) => `<option value="${v}" ${F.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </div>
        <section class="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
          <table class="w-full text-sm min-w-[920px]"><thead><tr class="border-b border-slate-200 bg-slate-50">${th('Shop')}${th('Naam')}${th('Role')}${th('User ID')}${th('Password')}${th('Kab / kisne set kiya')}${th('')}</tr></thead>
          <tbody>${rows.length ? rows.map((l) => { const pw = shown.get(l.user_id); return `<tr class="border-b border-slate-100 align-middle" data-pwrow="${esc(l.user_id)}">
            <td class="${td}"><div class="font-semibold">${esc(l.business_name || '—')}</div>${l.owner_name ? `<div class="text-[11px] text-slate-500">${esc(l.owner_name)}</div>` : ''}</td>
            <td class="${td}">${esc(l.display_name || '—')}</td>
            <td class="${td} whitespace-nowrap">${l.role === 'client' ? PK.badge('blue', 'Owner') : PK.badge('gray', 'Staff')}${l.disabled ? ` ${PK.badge('red', l.approval === 'pending' ? 'Approval pending' : 'Band')}` : ''}</td>
            <td class="${td}"><div class="flex items-center gap-1"><code class="font-mono text-[13px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 whitespace-nowrap">${esc(l.login_id)}</code>
              <button type="button" data-pwcopyid="${esc(l.user_id)}" class="p-2 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="User ID copy">${COPY}</button></div></td>
            <td class="${td}">${l.saved ? `<div class="flex items-center gap-1"><code data-pwtext class="font-mono text-[13px] bg-white border border-slate-200 rounded-lg px-2 py-1 min-w-[120px] whitespace-nowrap">${pw ? esc(pw) : '••••••••••'}</code>
                <button type="button" data-pwshow="${esc(l.user_id)}" class="p-2 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="${pw ? 'Password chhupao' : 'Password dikhao'}">${pw ? EYE_OFF : EYE}</button>
                <button type="button" data-pwcopy="${esc(l.user_id)}" class="p-2 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Password copy">${COPY}</button></div>`
              : '<span class="text-[12px] text-slate-400">Purana — save nahi</span>'}</td>
            <td class="${td} text-[11px] text-slate-500 whitespace-nowrap">${l.saved ? `${esc(fmt(l.set_at))}${l.set_by ? `<br>${esc(l.set_by)}` : ''}${l.views ? `<br>👁 ${l.views}× · ${esc(fmt(l.viewed_at))}` : ''}` : '—'}</td>
            <td class="${td} text-right"><button type="button" data-pwnew="${esc(l.user_id)}" class="${PK.cls.btnSm} ${l.saved ? 'bg-slate-100 hover:bg-slate-200' : 'bg-wa text-white hover:bg-wa-dark'} whitespace-nowrap">🔄 Naya password banao</button></td></tr>`; }).join('')
            : `<tr><td colspan="7" class="${td} text-center text-slate-500 py-8">Koi login nahi mila.</td></tr>`}</tbody></table></section></div>`;
      const set = (k, v) => { F[k] = v; draw(); };
      box.querySelector('[data-pw="q"]').oninput = PK.u.debounce((e) => { F.q = e.target.value; draw(); const i = box.querySelector('[data-pw="q"]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300);
      box.querySelectorAll('select[data-pw]').forEach((s) => (s.onchange = () => set(s.dataset.pw, s.value)));
    }
    async function reveal(uid) {
      if (shown.has(uid)) return shown.get(uid);
      const r = await PK.api('admin', { action: 'vault_reveal', user_id: uid });
      shown.set(uid, r.password);
      const l = list.find((x) => x.user_id === uid); if (l) { l.views = (l.views || 0) + 1; l.viewed_at = new Date().toISOString(); }
      setTimeout(() => { if (shown.delete(uid) && box.isConnected) draw(); }, 60000);   // hides again after 1 minute
      return r.password;
    }
    function newPw(l) {
      const m = PK.modal({ title: `Naya password — ${l.login_id}`, body: `
        <form class="space-y-3">
          <p class="text-sm text-slate-600">${esc(l.business_name)} · ${l.role === 'client' ? 'Owner' : 'Staff'}${l.display_name ? ` · ${esc(l.display_name)}` : ''}. Purana password turant band ho jayega — naya password client ko bata dijiye.</p>
          <label class="flex items-center gap-2 text-sm"><input type="radio" name="how" value="auto" checked class="accent-emerald-600"> Apne aap banao (aasaan, jaise <code>Sona-4827-Kp</code>)</label>
          <label class="flex items-center gap-2 text-sm"><input type="radio" name="how" value="own" class="accent-emerald-600"> Main khud likhunga</label>
          <input name="pw" type="text" minlength="8" autocomplete="off" class="${PK.cls.input} hidden" placeholder="Kam se kam 8 akshar">
          <p data-err class="text-sm text-red-700 hidden"></p>
          <div data-out></div>
          <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Password set karo</button>
        </form>` });
      const f = m.el.querySelector('form'), er = m.el.querySelector('[data-err]');
      f.addEventListener('change', () => f.elements.pw.classList.toggle('hidden', f.elements.how.value !== 'own'));
      f.onsubmit = async (e) => {
        e.preventDefault(); er.classList.add('hidden');
        const own = f.elements.how.value === 'own', pw = f.elements.pw.value;
        if (own && pw.length < 8) { er.textContent = 'Password kam se kam 8 akshar ka ho'; er.classList.remove('hidden'); return; }
        const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Set ho raha hai…';
        try {
          const r = await PK.api('admin', { action: 'vault_reset', user_id: l.user_id, ...(own ? { password: pw } : {}) });
          Object.assign(l, { saved: r.saved !== false, set_at: new Date().toISOString(), set_by: 'abhi (aap)' });
          shown.set(l.user_id, r.password);
          setTimeout(() => { if (shown.delete(l.user_id) && box.isConnected) draw(); }, 60000);
          f.innerHTML = `<div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 space-y-2">
            <div class="text-sm">✅ Naya password set ho gaya</div>
            <div class="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-sm"><span class="text-slate-500">User ID</span><code class="font-mono bg-white border rounded-lg px-2 py-1">${esc(r.login_id)}</code><button type="button" data-c="${esc(r.login_id)}" data-w="User ID" class="p-2 rounded-lg hover:bg-white" aria-label="User ID copy">${COPY}</button>
              <span class="text-slate-500">Password</span><code class="font-mono bg-white border rounded-lg px-2 py-1">${esc(r.password)}</code><button type="button" data-c="${esc(r.password)}" data-w="Password" class="p-2 rounded-lg hover:bg-white" aria-label="Password copy">${COPY}</button></div>
            <button type="button" data-both class="${PK.cls.btnSm} bg-white border border-slate-300">📋 Dono copy karo (client ko bhejne ke liye)</button></div>`;
          f.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => copy(b.dataset.c, b.dataset.w)));
          f.querySelector('[data-both]').onclick = () => copy(`Bolta Sunta Khata login\nUser ID: ${r.login_id}\nPassword: ${r.password}\n${location.origin}`, 'User ID + password');
          draw();
        } catch (x) { btn.disabled = false; btn.textContent = 'Password set karo'; er.textContent = x.message; er.classList.remove('hidden'); }
      };
    }
    box.addEventListener('click', async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      const L = (id) => list.find((x) => x.user_id === id);
      try {
        if (t.dataset.pwcopyid) return copy(L(t.dataset.pwcopyid).login_id, 'User ID');
        if (t.dataset.pwshow) { const id = t.dataset.pwshow; if (shown.has(id)) shown.delete(id); else await reveal(id); return again(); }
        if (t.dataset.pwcopy) { const p = await reveal(t.dataset.pwcopy); again(); return copy(p, 'Password'); }
        if (t.dataset.pwnew) return newPw(L(t.dataset.pwnew));
      } catch (x) { PK.toast(x.message, 'error'); }
    });
    draw();
  }
  PK.pwManager = { mount };
})(window.PK);
