/* =====================================================================
   Pree Khata — staff.js
   "Staff Logins" page for the Shop Owner (and the Super Admin in support mode).
   Create / rename / reset password / disable / delete cashier & billing-operator IDs
   through /api/staff. Shows each staff member's bills (last 30 days) for the audit trail.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num } = PK.u;

  const genPassword = () => { const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; return Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => cs[x % cs.length]).join(''); };
  const api = (action, extra = {}) => PK.api('staff', { action, client_id: PK.state.clientId, ...extra });

  function credCard(c, id, pw) {
    const text = `${(PK.state.brand && PK.state.brand.brand_name) || 'Pree Khata'} – ${c.business_name}\nWebsite: ${location.origin}\nUser ID: ${id}\nPassword: ${pw}`;
    return { html: `<div class="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-1">
      <div class="text-sm font-bold text-emerald-900">Login details — abhi copy kar lijiye, password dobara nahi dikhega</div>
      <div class="font-mono text-sm">User ID: <b>${esc(id)}</b></div><div class="font-mono text-sm">Password: <b>${esc(pw)}</b></div>
      <div class="flex gap-2 pt-2 flex-wrap"><button type="button" data-copycred class="${PK.cls.btnSm} bg-white border border-emerald-300">Copy</button>
      <a class="${PK.cls.btnSm} bg-wa text-white" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Send on WhatsApp</a></div></div>`, text };
  }
  function showCred(box, c, id, pw) {
    const cc = credCard(c, id, pw); box.innerHTML = cc.html;
    const b = box.querySelector('[data-copycred]');
    b.onclick = async () => { try { await navigator.clipboard.writeText(cc.text); b.textContent = 'Copied ✓'; } catch (x) { b.textContent = 'Copy blocked'; } };
  }

  PK.register('staff', {
    managersOnly: true,
    async render(root) {
      const c = PK.client();
      if (!c || !PK.canManageStaff()) { root.innerHTML = ''; return; }
      let staff = [], err = '';
      try { staff = (await api('list')).staff; } catch (e) { err = e.message; }
      const [gte, lt] = PK.dateBounds(PK.u.addDays(PK.u.today(), -29), PK.u.today());
      const bills = await PK.db.all(() => PK.sb.from('bills').select('created_by_user_id,created_by_name,total_amount').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt));
      const by = {};
      for (const b of bills) { const k = b.created_by_user_id || '—'; (by[k] = by[k] || { n: 0, t: 0, name: b.created_by_name }); by[k].n++; by[k].t += num(b.total_amount); }

      root.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl font-extrabold leading-none">Staff Logins</h1>
              <p class="text-sm text-slate-500 mt-1">${esc(c.business_name)} · Cashier / billing operator ke alag ID. Har bill par unka naam aata hai.</p></div>
            <button id="st-add" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark" ${err ? 'disabled' : ''}>+ Add Staff</button>
          </div>
          ${err ? `<div class="${PK.cls.card} p-4 border-amber-300 bg-amber-50 text-sm text-amber-900"><b>Staff list load nahi hui:</b> ${esc(err)}</div>` : ''}
          <section class="${PK.cls.card} p-3 sm:p-5 overflow-x-auto">
            ${staff.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">
              <th class="${PK.cls.th}">Naam</th><th class="${PK.cls.th}">User ID</th><th class="${PK.cls.th}">Status</th><th class="${PK.cls.th} text-right">Bills (30 din)</th><th></th></tr></thead>
              <tbody>${staff.map((s) => { const st = by[s.user_id] || { n: 0, t: 0 }; return `<tr class="border-b border-slate-100">
                <td class="${PK.cls.td} font-semibold">${esc(s.display_name || '—')}</td>
                <td class="${PK.cls.td} font-mono">${esc(s.login_id)}</td>
                <td class="${PK.cls.td}">${s.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}</td>
                <td class="${PK.cls.td} text-right whitespace-nowrap">${nf(st.n)} · ${rs(st.t)}</td>
                <td class="${PK.cls.td} text-right"><button data-manage="${esc(s.user_id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Manage</button></td></tr>`; }).join('')}</tbody></table>`
            : `<p class="text-slate-500 py-10 text-center">${err ? '' : 'Abhi koi staff ID nahi. "+ Add Staff" dabakar cashier ka login banaiye.'}</p>`}
          </section>
          <section class="${PK.cls.card} p-3 sm:p-5">
            <h2 class="font-head text-lg font-bold mb-2">Kisne kitne bill banaye (30 din)</h2>
            ${Object.keys(by).length ? `<div class="space-y-2">${Object.entries(by).sort((a, b) => b[1].t - a[1].t).map(([, v]) => `<div class="flex justify-between gap-3 text-sm border-b border-slate-100 pb-1"><span>${esc(v.name || 'Unknown (purane bill)')}</span><span class="whitespace-nowrap font-semibold">${nf(v.n)} bills · ${rs(v.t)}</span></div>`).join('')}</div>` : '<p class="text-sm text-slate-500">Abhi koi bill nahi.</p>'}
          </section>
        </div>`;
      const add = root.querySelector('#st-add'); if (add) add.onclick = () => createForm(c);
      root.querySelectorAll('[data-manage]').forEach((b) => (b.onclick = () => manage(c, staff.find((s) => s.user_id === b.dataset.manage))));
    },
  });

  function createForm(c) {
    const m = PK.modal({ title: 'Naya Staff / Add Staff', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Staff ka naam (bill par dikhega)</span><input name="name" required maxlength="40" class="${PK.cls.input}" placeholder="e.g. Ramu"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">User ID</span><input name="lid" required class="${PK.cls.input} font-mono lowercase" placeholder="e.g. sharma.ramu"><span class="text-xs text-slate-500">3–32 letters/numbers, . _ - · poore system mein unique</span></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span><div class="flex gap-2"><input name="pw" required minlength="8" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div></label>
        <p data-err class="text-sm text-red-700 hidden"></p><div data-out></div>
        <button type="submit" class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Create staff login</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    f.elements.name.oninput = () => { if (!f.elements.lid.dataset.touched) f.elements.lid.value = `${(c.business_name || '').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '')}.${f.elements.name.value.toLowerCase().replace(/[^a-z0-9]+/g, '')}`.slice(0, 32); };
    f.elements.lid.oninput = () => (f.elements.lid.dataset.touched = '1');
    m.el.querySelector('[data-gen]').onclick = () => (f.elements.pw.value = genPassword());
    f.onsubmit = async (e) => {
      e.preventDefault();
      const id = f.elements.lid.value.trim().toLowerCase(), pw = f.elements.pw.value;
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true; err.classList.add('hidden');
      try {
        await api('create', { login_id: id, password: pw, display_name: f.elements.name.value.trim() });
        showCred(m.el.querySelector('[data-out]'), c, id, pw);
        btn.textContent = 'Done'; btn.disabled = false;
        f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('staff'); };
        PK.toast('Staff login ban gaya');
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
    };
  }

  function manage(c, s) {
    const m = PK.modal({ title: `Staff – ${s.display_name || s.login_id}`, body: `
      <div class="space-y-4">
        <div class="flex items-center gap-2"><span class="font-mono font-bold">${esc(s.login_id)}</span>${s.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}</div>
        <form data-f="name" class="space-y-2"><div class="text-sm font-bold text-slate-600">Naam (bill par)</div>
          <div class="flex gap-2"><input name="name" maxlength="40" class="${PK.cls.input}" value="${esc(s.display_name || '')}"><button class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Save</button></div></form>
        <form data-f="pw" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">Reset password</div>
          <div class="flex gap-2"><input name="pw" minlength="8" required class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div>
          <button class="${PK.cls.btn} w-full bg-ink text-white">Set new password</button><div data-out></div></form>
        <form data-f="id" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">Change User ID</div>
          <input name="lid" required class="${PK.cls.input} font-mono lowercase" value="${esc(s.login_id)}">
          <button class="${PK.cls.btn} w-full bg-slate-100 hover:bg-slate-200">Save new User ID</button></form>
        <div class="flex gap-2 pt-3 border-t border-slate-200 flex-wrap">
          <button data-toggle class="${PK.cls.btn} flex-1 ${s.disabled ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}">${s.disabled ? 'Enable login' : 'Disable login'}</button>
          <button data-del class="${PK.cls.btn} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>
        </div>
        <p class="text-xs text-slate-500">Delete karne par bhi purane bills par "Generated by" naam bana rehta hai.</p>
        <p data-err class="text-sm text-red-700 hidden"></p>
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]');
    const fail = (x) => { err.textContent = x.message; err.classList.remove('hidden'); };
    const fn = el.querySelector('[data-f="name"]'), fp = el.querySelector('[data-f="pw"]'), fi = el.querySelector('[data-f="id"]');
    fn.onsubmit = async (e) => { e.preventDefault(); try { await api('update', { user_id: s.user_id, display_name: fn.elements.name.value.trim() }); m.close(); PK.toast('Naam save ho gaya'); PK.show('staff'); } catch (x) { fail(x); } };
    el.querySelector('[data-gen]').onclick = () => (fp.elements.pw.value = genPassword());
    fp.onsubmit = async (e) => { e.preventDefault(); const pw = fp.elements.pw.value; try { await api('password', { user_id: s.user_id, password: pw }); showCred(fp.querySelector('[data-out]'), c, s.login_id, pw); PK.toast('Password badal gaya'); } catch (x) { fail(x); } };
    fi.onsubmit = async (e) => { e.preventDefault(); try { await api('rename', { user_id: s.user_id, login_id: fi.elements.lid.value.trim().toLowerCase() }); m.close(); PK.toast('User ID badal gaya'); PK.show('staff'); } catch (x) { fail(x); } };
    el.querySelector('[data-toggle]').onclick = async () => { try { await api(s.disabled ? 'enable' : 'disable', { user_id: s.user_id }); m.close(); PK.toast(s.disabled ? 'Login chalu' : 'Login band'); PK.show('staff'); } catch (x) { fail(x); } };
    const del = el.querySelector('[data-del]');
    del.onclick = async () => {
      if (!(await PK.confirm({ title: `Delete staff – ${s.display_name || s.login_id}?`, html: `Login <b class="font-mono">${esc(s.login_id)}</b> hamesha ke liye hat jayega. Purane bills par "Generated by" naam bana rahega.` }))) return;
      try { await api('delete', { user_id: s.user_id }); m.close(); PK.toast('Staff login delete ho gaya'); PK.show('staff'); } catch (x) { fail(x); }
    };
  }
})(window.PK);
