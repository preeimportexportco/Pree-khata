/* =====================================================================
   Pree Khata — admin-portal.js
   Super Admin: client overview, plans, GST ON/OFF, add/edit client,
   Client Logo Manager (upload → resized Data URL, or https URL; update/remove),
   and "View as Client" support mode.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, num } = PK.u;
  const AI_COST_PER_MESSAGE = 0.35; // ₹ estimate per parsed WhatsApp message — change to your real rate
  const A = { q: '', plan: 'all' };

  PK.register('admin', {
    adminOnly: true,
    async render(root) {
      if (!PK.isAdmin()) { root.innerHTML = ''; return; }
      const clients = PK.state.clients;
      let logins = {}, loginErr = '', staffCount = {}, admins = [];
      try {
        const [r, a] = await Promise.all([PK.api('admin', { action: 'logins_list' }), PK.api('admin', { action: 'admins_list' })]);
        for (const l of r.logins) logins[String(l.client_id)] = l;
        staffCount = r.staff_count || {}; admins = a.admins || [];
      } catch (e) { loginErr = e.message; }
      const from30 = PK.u.addDays(PK.u.today(), -29);
      const [gte, lt] = PK.dateBounds(from30, PK.u.today());
      const bills = await PK.db.all(() => PK.sb.from('bills').select('client_id,total_amount,sale_date,whatsapp_message').gte('sale_date', gte).lt('sale_date', lt));
      const today = PK.u.today();
      const stats = {};
      for (const c of clients) stats[c.id] = { b30: 0, s30: 0, bToday: 0, sToday: 0, msgs: new Set() };
      for (const b of bills) {
        const s = stats[b.client_id]; if (!s) continue;
        s.b30++; s.s30 += num(b.total_amount);
        s.msgs.add(`${b.sale_date}|${b.whatsapp_message || ''}`);
        if (PK.u.dayKey(b.sale_date) === today) { s.bToday++; s.sToday += num(b.total_amount); }
      }
      const tot = Object.values(stats).reduce((a, s) => ({ bToday: a.bToday + s.bToday, sToday: a.sToday + s.sToday, msgs: a.msgs + s.msgs.size }), { bToday: 0, sToday: 0, msgs: 0 });
      const active = clients.filter((c) => c.plan_status === 'Active').length;
      const due = clients.filter((c) => c.plan_status === 'Payment Due').length;
      const q = A.q.trim().toLowerCase();
      const list = clients.filter((c) => (A.plan === 'all' || c.plan_status === A.plan) && (!q || `${c.business_name} ${c.owner_name || ''}`.toLowerCase().includes(q)));

      const kpi = (l, v, s, tone = '') => `<div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-slate-500">${l}</div><div class="font-head font-extrabold leading-none mt-2 whitespace-nowrap ${tone}" style="font-size:clamp(24px,3.4vw,34px)">${v}</div><div class="text-xs text-slate-500 mt-1">${s}</div></div>`;
      root.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl sm:text-4xl font-extrabold leading-none">Pree Admin</h1><p class="text-sm text-slate-500 mt-1">Super Admin Portal · sab clients ek jagah</p></div>
            <div class="flex gap-2 flex-wrap">
              <button id="ad-check" class="${PK.cls.btn} bg-white border border-slate-300 hover:bg-slate-50">Server check</button>
              <button id="ad-add" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">+ Add Client</button>
            </div>
          </div>
          <section class="${PK.cls.card} p-4 flex flex-wrap items-center gap-4">
            <div id="ad-brand-logo"></div>
            <div class="mr-auto"><div class="text-xs font-semibold text-slate-500">Aapka brand / Your logo</div><div class="font-head text-xl font-bold">${esc(PK.state.brand.brand_name || 'Pree Khata')}</div><div class="text-xs text-slate-500">Login page, header aur sab clients ko dikhta hai</div></div>
            <button id="ad-brand" class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Change my logo / name</button>
            <button id="ad-brand-reset" class="${PK.cls.btn} bg-white border border-slate-300">Reset logo &amp; name</button>
            <button data-go-appearance class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Themes &amp; fonts</button>
            <button id="btn-mypass" class="${PK.cls.btn} bg-slate-100 hover:bg-slate-200">Change my password</button>
          </section>
          ${loginErr ? `<div class="${PK.cls.card} p-4 !border-amber-300 !bg-amber-50 text-sm text-amber-900 flex flex-wrap items-center gap-3"><div class="flex-1"><b>Server se logins load nahi hue:</b> ${esc(loginErr)}</div><button data-check class="${PK.cls.btnSm} bg-white border border-amber-300">Run server check</button></div>` : ''}
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            ${kpi('Active Clients', `${active} / ${clients.length}`, due ? `${due} payment due` : 'Koi due nahi', 'text-emerald-700')}
            ${kpi('Bills Today', nf(tot.bToday), 'Sab clients milake')}
            ${kpi('Sale Today', rs(tot.sToday), 'Sab clients milake')}
            ${kpi('AI Usage Cost (est.)', rs(tot.msgs * AI_COST_PER_MESSAGE), `${nf(tot.msgs)} messages · 30 din · ₹${AI_COST_PER_MESSAGE}/msg`, 'text-amber-700')}
          </div>
          <section class="${PK.cls.card} p-3 sm:p-5">
            <div class="flex flex-wrap items-center gap-2 mb-3">
              <h2 class="font-head text-xl font-bold mr-auto">Client Management</h2>
              <input id="ad-q" class="${PK.cls.input} !h-10 max-w-[220px]" placeholder="Search business / owner" value="${esc(A.q)}">
              <select id="ad-plan" class="h-10 border border-slate-300 rounded-lg px-2 bg-white"><option value="all">All plans</option>${PK.C.PLANS.map((p) => `<option>${esc(p)}</option>`).join('')}</select>
            </div>
            <div class="overflow-x-auto">
            ${list.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">
              <th class="${PK.cls.th}">Business</th><th class="${PK.cls.th}">Plan Status</th><th class="${PK.cls.th}">GST</th><th class="${PK.cls.th}">Owner Login</th><th class="${PK.cls.th} text-right">Staff</th><th class="${PK.cls.th} text-right">Bills (30d)</th><th class="${PK.cls.th} text-right">Today</th><th class="${PK.cls.th} text-right">AI est.</th><th></th></tr></thead>
              <tbody>${list.map((c) => { const s = stats[c.id] || { b30: 0, bToday: 0, sToday: 0, msgs: new Set() }; return `
                <tr class="border-b border-slate-100">
                  <td class="${PK.cls.td}"><div class="flex items-center gap-3">${PK.logoHTML(c, 40)}<div><div class="font-semibold">${esc(c.business_name)}</div><div class="text-xs text-slate-500">${esc(c.owner_name || '—')}</div></div></div></td>
                  <td class="${PK.cls.td}"><select data-plan="${esc(c.id)}" class="h-9 border border-slate-300 rounded-lg px-2 bg-white text-sm">${PK.C.PLANS.concat(PK.C.PLANS.includes(c.plan_status) || !c.plan_status ? [] : [c.plan_status]).map((p) => `<option ${p === c.plan_status ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select><div class="mt-1">${PK.planBadge(c.plan_status)}</div></td>
                  <td class="${PK.cls.td}"><button data-gst="${esc(c.id)}" role="switch" aria-checked="${!!c.gst_enabled}" class="w-14 h-8 rounded-full relative ${c.gst_enabled ? 'bg-wa' : 'bg-slate-300'}" aria-label="GST for ${esc(c.business_name)}"><span class="absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${c.gst_enabled ? 'left-7' : 'left-1'}"></span></button><div class="text-xs text-slate-500 mt-1">${c.gst_enabled ? 'ON' : 'OFF'}</div></td>
                  <td class="${PK.cls.td}">${(() => { const l = logins[String(c.id)]; return l
                    ? `<div class="font-mono text-sm">${esc(l.login_id)}</div>${l.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')} <button data-login="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 mt-1">Manage</button>`
                    : `<button data-login="${esc(c.id)}" ${loginErr ? 'disabled' : ''} class="${PK.cls.btnSm} bg-emerald-50 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">+ Create login</button>`; })()}</td>
                  <td class="${PK.cls.td} text-right"><button data-staff="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 whitespace-nowrap">${nf(staffCount[c.id] || staffCount[String(c.id)] || 0)} staff</button></td>
                  <td class="${PK.cls.td} text-right font-semibold">${nf(s.b30)}</td>
                  <td class="${PK.cls.td} text-right whitespace-nowrap">${nf(s.bToday)} · ${rs(s.sToday)}</td>
                  <td class="${PK.cls.td} text-right whitespace-nowrap">${rs(s.msgs.size * AI_COST_PER_MESSAGE)}</td>
                  <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-2 flex-wrap">
                    <button data-logo="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Logo</button>
                    <button data-edit="${esc(c.id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Edit</button>
                    <button data-viewas="${esc(c.id)}" class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark whitespace-nowrap">Login as Client</button>
                    <button data-cdel="${esc(c.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">Delete</button>
                  </div></td>
                </tr>`; }).join('')}</tbody></table>`
            : `<p class="text-slate-500 py-10 text-center">${clients.length ? 'Is filter mein koi client nahi.' : 'Abhi koi client nahi — "+ Add Client" dabaiye.'}</p>`}
            </div>
          </section>

          <section id="ad-ewb" class="${PK.cls.card} p-3 sm:p-5"></section>

          <section class="${PK.cls.card} p-3 sm:p-5">
            <div class="flex flex-wrap items-center gap-2 mb-3">
              <h2 class="font-head text-xl font-bold mr-auto">Admin Accounts</h2>
              <button id="ad-newadmin" ${loginErr ? 'disabled' : ''} class="${PK.cls.btn} bg-ink text-white">+ Add Admin</button>
            </div>
            ${admins.length ? `<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b border-slate-200"><th class="${PK.cls.th}">Naam</th><th class="${PK.cls.th}">Admin ID</th><th class="${PK.cls.th}">Status</th><th></th></tr></thead>
              <tbody>${admins.map((a) => `<tr class="border-b border-slate-100">
                <td class="${PK.cls.td} font-semibold">${esc(a.display_name || '—')} ${a.self ? PK.badge('blue', 'You') : ''}</td>
                <td class="${PK.cls.td} font-mono">${esc(a.login_id)}</td>
                <td class="${PK.cls.td}">${a.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}</td>
                <td class="${PK.cls.td} text-right"><button data-admin="${esc(a.user_id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">${a.self ? 'Edit my ID / password' : 'Manage'}</button></td></tr>`).join('')}</tbody></table></div>`
            : `<p class="text-sm text-slate-500">${loginErr ? 'Admin list load nahi hui.' : 'Koi admin nahi mila.'}</p>`}
          </section>
        </div>`;

      const $ = (s) => root.querySelector(s);
      $('#ad-plan').value = A.plan;
      $('#ad-plan').onchange = (e) => { A.plan = e.target.value; PK.show('admin'); };
      $('#ad-q').oninput = PK.u.debounce((e) => { A.q = e.target.value; PK.show('admin'); }, 400);
      $('#ad-add').onclick = () => clientForm(null);
      root.querySelectorAll('[data-plan]').forEach((s) => (s.onchange = () => setPlan(s.dataset.plan, s.value)));
      root.querySelectorAll('[data-gst]').forEach((b) => (b.onclick = () => PK.toggleGst(b.dataset.gst)));
      root.querySelectorAll('[data-logo]').forEach((b) => (b.onclick = () => { const c = find(b.dataset.logo); logoManager({ title: `Logo – ${c.business_name}`, current: c.logo_url, save: (url) => updateClient(c.id, { logo_url: url }, url ? 'Logo save ho gaya' : 'Logo hata diya') }); }));
      root.querySelectorAll('[data-login]').forEach((b) => (b.onclick = () => loginManager(find(b.dataset.login), logins[b.dataset.login])));
      root.querySelector('#ad-brand-logo').innerHTML = PK.state.brand.logo_url ? `<img src="${esc(PK.state.brand.logo_url)}" alt="" class="w-16 h-16 rounded-2xl object-contain bg-white border border-slate-200">` : '<div class="w-16 h-16 rounded-2xl bg-wa text-white grid place-items-center font-head font-extrabold text-3xl">P</div>';
      root.querySelector('#ad-brand').onclick = brandManager;
      root.querySelector('[data-go-appearance]').onclick = () => PK.show('appearance');
      root.querySelector('#ad-brand-reset').onclick = async () => {
        if (!(await PK.confirm({ title: 'Reset brand?', html: 'Logo hat jayega aur naam wapas "Pree Khata" ho jayega (login page aur header par).', okLabel: 'Reset', danger: false }))) return;
        const rows = await PK.db.run(PK.sb.from('app_settings').update({ logo_url: null, brand_name: 'Pree Khata', updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
        if (!rows.length) return PK.toast('Reset blocked — run supabase/setup.sql', 'error');
        PK.state.brand = { brand_name: 'Pree Khata', logo_url: null }; PK.renderChrome(); PK.toast('Brand reset ho gaya'); PK.show('admin');
      };
      ewbConfigSection(root.querySelector('#ad-ewb'));
      root.querySelector('#ad-newadmin').onclick = adminCreate;
      root.querySelectorAll('[data-admin]').forEach((b) => (b.onclick = () => adminManage(admins.find((a) => a.user_id === b.dataset.admin), admins.length)));
      root.querySelectorAll('[data-staff]').forEach((b) => (b.onclick = () => PK.loginAsClient(b.dataset.staff, 'staff')));
      root.querySelectorAll('[data-cdel]').forEach((b) => (b.onclick = () => deleteClient(find(b.dataset.cdel), logins[b.dataset.cdel], staffCount[b.dataset.cdel] || 0)));
      $('#ad-check').onclick = PK.serverCheck;
      root.querySelectorAll('[data-check]').forEach((b) => (b.onclick = PK.serverCheck));
      root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => clientForm(find(b.dataset.edit))));
      root.querySelectorAll('[data-viewas]').forEach((b) => (b.onclick = () => PK.loginAsClient(b.dataset.viewas, 'bot')));
    },
  });

  const find = (id) => PK.state.clients.find((c) => String(c.id) === String(id));

  async function updateClient(id, patch, okMsg) {
    const rows = await PK.db.run(PK.sb.from('clients').update(patch).eq('id', id).select('id'));
    if (!rows.length) { PK.toast('Update blocked — check RLS UPDATE policy on clients', 'error'); throw new Error('blocked'); }
    PK.updateClientLocal(id, patch);
    if (okMsg) PK.toast(okMsg);
  }

  async function setPlan(id, plan) {
    try { await updateClient(id, { plan_status: plan }, `${find(id).business_name}: plan → ${plan}`); } catch (e) {}
    PK.show('admin');
  }

  function clientForm(c) {
    const edit = !!c;
    const m = PK.modal({ title: edit ? `Edit – ${c.business_name}` : 'Naya Client / Add Client', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Business name</span><input name="business_name" required class="${PK.cls.input}" value="${esc(c ? c.business_name : '')}" placeholder="e.g. Sharma Hardware"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Owner name</span><input name="owner_name" class="${PK.cls.input}" value="${esc(c ? c.owner_name || '' : '')}" placeholder="e.g. Rajesh Sharma"></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Plan status</span><select name="plan_status" class="${PK.cls.input}">${PK.C.PLANS.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
          <label class="flex items-center gap-2 mt-6"><input type="checkbox" name="gst_enabled" class="w-5 h-5 accent-blue-600"> <span class="font-semibold">GST ON</span></label>
        </div>
        <div class="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200">
          <div class="col-span-2 text-sm font-bold text-slate-600">GST & address (E-Way Bill ke liye)</div>
          <label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">GSTIN</span><input name="gstin" maxlength="15" class="${PK.cls.input} uppercase font-mono" value="${esc(c ? c.gstin || '' : '')}"></label>
          <label class="block col-span-2 sm:col-span-1"><span class="block text-sm font-semibold text-slate-600 mb-1">State</span><select name="state_code" class="${PK.cls.input}">${PK.stateOptions(c && c.state_code)}</select></label>
          <label class="block col-span-2"><span class="block text-sm font-semibold text-slate-600 mb-1">Address</span><input name="address" class="${PK.cls.input}" value="${esc(c ? c.address || '' : '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">City / Place</span><input name="place" class="${PK.cls.input}" value="${esc(c ? c.place || '' : '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Pincode</span><input name="pincode" maxlength="6" inputmode="numeric" class="${PK.cls.input}" value="${esc(c ? c.pincode || '' : '')}"></label>
        </div>
        ${edit ? `<div class="pt-2 border-t border-slate-200 space-y-2" data-ewb>
          <div class="text-sm font-bold text-slate-600">E-Way Bill API login <span data-ewb-state class="font-normal text-slate-400">loading…</span></div>
          <p class="text-xs text-slate-500">Client ke ewaybillgst.gov.in account mein: Registration → For GSP → apna GSP chunkar API username/password banaiye, phir yahan daaliye. Password server par rehta hai, browser mein nahi aata.</p>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">API username</span><input name="ewb_user" autocomplete="off" class="${PK.cls.input}"></label>
            <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">API password</span><input name="ewb_pass" type="password" autocomplete="new-password" class="${PK.cls.input}" placeholder="khaali = purana rakho"></label>
          </div></div>` : `<div class="pt-3 border-t border-slate-200 space-y-2">
            <label class="flex items-center gap-2"><input type="checkbox" name="mklogin" checked class="w-5 h-5 accent-blue-600"> <span class="text-sm font-bold text-slate-700">Owner ka login abhi banao (User ID + Password)</span></label>
            <div data-loginbox class="grid sm:grid-cols-2 gap-3 bg-blue-50/60 rounded-xl p-3">
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">User ID</span><input name="lid" class="${PK.cls.input} font-mono lowercase" placeholder="e.g. sharma.hardware" autocapitalize="none"></label>
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Password</span><div class="flex gap-2"><input name="lpw" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-white border border-slate-300">New</button></div></label>
              <p class="sm:col-span-2 text-xs text-slate-500">Password baad mein "Manage" se reset ho sakta hai. Warehouse client khud banayega (koi default nahi).</p>
            </div><div data-out></div></div>`}
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Create client'}</button>
      </form>`, wide: true });
    const f = m.el.querySelector('form');
    f.elements.plan_status.value = c ? (c.plan_status || 'Active') : 'Trial';
    f.elements.gst_enabled.checked = c ? !!c.gst_enabled : true;
    const err = m.el.querySelector('[data-err]');
    if (!edit) {
      const E0 = f.elements, box = m.el.querySelector('[data-loginbox]');
      E0.mklogin.onchange = () => box.classList.toggle('hidden', !E0.mklogin.checked);
      m.el.querySelector('[data-gen]').onclick = () => (E0.lpw.value = genPassword());
      E0.business_name.oninput = () => { if (!E0.lid.dataset.touched) E0.lid.value = suggestId({ business_name: E0.business_name.value }); };
      E0.lid.oninput = () => (E0.lid.dataset.touched = '1');
    }
    if (edit) PK.api('admin', { action: 'ewb_get', client_id: c.id }).then((r) => {
      f.elements.ewb_user.value = r.ewb_username || '';
      m.el.querySelector('[data-ewb-state]').textContent = r.configured ? `· saved ✓ (${r.mode === 'live' ? r.env : 'simulator mode'})` : '· not set';
    }).catch((x) => { m.el.querySelector('[data-ewb-state]').textContent = '· ' + x.message; });
    f.elements.gstin.oninput = () => { const g = f.elements.gstin.value.toUpperCase(); if (/^\d{2}/.test(g) && !f.elements.state_code.value) f.elements.state_code.value = String(Number(g.slice(0, 2))); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const E = f.elements;
      const row = { business_name: E.business_name.value.trim(), owner_name: E.owner_name.value.trim() || null, plan_status: E.plan_status.value, gst_enabled: E.gst_enabled.checked,
        gstin: E.gstin.value.trim().toUpperCase() || null, address: E.address.value.trim() || null, place: E.place.value.trim() || null,
        pincode: E.pincode.value.replace(/\D/g, '') || null, state_code: E.state_code.value ? Number(E.state_code.value) : null };
      const bad = [];
      if (!row.business_name) bad.push('Business name zaroori hai');
      if (row.gstin && !PK.GSTIN_RE.test(row.gstin)) bad.push('GSTIN format galat hai');
      if (row.pincode && !/^\d{6}$/.test(row.pincode)) bad.push('Pincode 6 digit');
      if (bad.length) { err.textContent = bad.join(' · '); err.classList.remove('hidden'); return; }
      const btn = f.querySelector('button:last-of-type'); btn.disabled = true;
      try {
        if (edit) {
          await updateClient(c.id, row, 'Client update ho gaya');
          if (E.ewb_user.value.trim() || E.ewb_pass.value) {
            await PK.api('admin', { action: 'ewb_set', client_id: c.id, ewb_gstin: row.gstin, ewb_username: E.ewb_user.value.trim(), ewb_password: E.ewb_pass.value });
            PK.toast('E-Way API login save ho gaya');
          }
        }
        else {
          const login = E.mklogin.checked ? { login_id: E.lid.value.trim().toLowerCase(), password: E.lpw.value, display_name: row.owner_name } : null;
          if (login && (!login.login_id || login.password.length < 8)) { err.textContent = 'User ID aur kam se kam 8 character ka password daaliye'; err.classList.remove('hidden'); btn.disabled = false; return; }
          const r = await PK.api('admin', { action: 'client_create', ...row, login });
          await PK.loadClients(); PK.renderChrome();
          PK.toast(`${row.business_name} add ho gaya`);
          if (login) {
            m.el.querySelector('[data-out]').innerHTML = credentialCard(r.login_id, login.password, row); bindCopy(m.el, r.login_id, login.password, row);
            btn.textContent = 'Done'; btn.disabled = false;
            f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); };
            return;
          }
        }
        m.close(); PK.show('admin');
      } catch (x) { if (x && x.message && x.message !== 'blocked') { err.textContent = x.message; err.classList.remove('hidden'); } btn.disabled = false; }
    };
  }

  /* ---------- E-Way Bill API Config (plug-and-play: env vars or this panel) ---------- */
  const EWB_UI = [
    ['mode', 'Mode', 'select', 'simulator = no government call · sandbox = provider test server · live = real NIC E-Way Bills', 'EWB_MODE'],
    ['provider_url', 'Provider / GSP base URL', 'text', 'e.g. https://api-sandbox.your-gsp.com/ewb/v1.03', 'EWB_PROVIDER_URL'],
    ['client_id', 'Client ID (from GSP / NIC)', 'text', 'Sent as "client-id" header', 'EWB_CLIENT_ID'],
    ['client_secret', 'Client Secret', 'secret', 'Sent as "client-secret" header', 'EWB_CLIENT_SECRET'],
    ['auth_path', 'Auth path', 'text', 'Default /auth (some GSPs: /authenticate)', 'EWB_AUTH_PATH'],
    ['api_path', 'API path', 'text', 'Default /ewayapi', 'EWB_API_PATH'],
    ['auth_style', 'Auth style', 'style', 'v103 = whole payload encrypted (most GSPs) · legacy = password & key encrypted separately', 'EWB_AUTH_STYLE'],
    ['public_key', 'Public key (PEM)', 'secretarea', 'From your GSP / NIC — -----BEGIN PUBLIC KEY-----', 'EWB_PUBLIC_KEY'],
    ['gsp_headers', 'Extra headers (JSON)', 'secretarea', 'e.g. {"X-CT-Auth-Token":"…"}', 'EWB_GSP_HEADERS'],
  ];
  async function ewbConfigSection(box) {
    if (!box) return;
    box.innerHTML = '<h2 class="font-head text-xl font-bold">E-Way Bill API Config</h2><p class="text-sm text-slate-500 mt-1">Loading…</p>';
    let cfg;
    try { cfg = (await PK.api('admin', { action: 'ewb_config_get' })).fields; }
    catch (e) { box.innerHTML = `<h2 class="font-head text-xl font-bold">E-Way Bill API Config</h2><p class="text-sm text-red-700 mt-1">${esc(e.message)}</p>`; return; }
    const src = (f) => (f.source === 'env' ? PK.badge('blue', 'Vercel env (locked)') : f.source === 'panel' ? PK.badge('green', 'Saved here') : PK.badge('gray', 'Default'));
    const clients = PK.state.clients;
    box.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 mb-1"><h2 class="font-head text-xl font-bold mr-auto">E-Way Bill API Config</h2>${PK.badge(cfg.mode.value === 'live' ? 'green' : cfg.mode.value === 'sandbox' ? 'blue' : 'amber', (cfg.mode.value || 'simulator').toUpperCase())}</div>
      <p class="text-sm text-slate-500 mb-4">Provider details yahan ek baar bhariye (ya Vercel env mein) — code badalne ki zaroorat nahi. Har client ka NIC/GSP API username-password client ke <b>Edit</b> mein jata hai. Secret values kabhi browser mein wapas nahi aati.</p>
      <form class="grid md:grid-cols-2 gap-3">
        ${EWB_UI.map(([k, label, type, hint, env]) => { const f = cfg[k] || { source: 'default', value: '', set: false }; const locked = f.source === 'env'; return `
          <label class="block ${type === 'secretarea' ? 'md:col-span-2' : ''}"><span class="flex items-center gap-2 text-sm font-semibold text-slate-600 mb-1">${label} ${src(f)}</span>
            ${type === 'select' ? `<select name="${k}" ${locked ? 'disabled' : ''} class="${PK.cls.input}">${['simulator', 'sandbox', 'live'].map((o) => `<option ${f.value === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
            : type === 'style' ? `<select name="${k}" ${locked ? 'disabled' : ''} class="${PK.cls.input}">${['v103', 'legacy'].map((o) => `<option ${f.value === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
            : type === 'secret' ? `<input name="${k}" type="password" autocomplete="new-password" ${locked ? 'disabled' : ''} class="${PK.cls.input}" placeholder="${f.set ? '•••••••• (saved — khaali chhodo to wahi rahega)' : 'not set'}">`
            : type === 'secretarea' ? `<textarea name="${k}" rows="3" ${locked ? 'disabled' : ''} class="${PK.cls.input} !h-auto py-2 font-mono text-xs" placeholder="${f.set ? '(saved — khaali chhodo to wahi rahega)' : esc(hint)}"></textarea>`
            : `<input name="${k}" ${locked ? 'disabled' : ''} class="${PK.cls.input}" value="${esc(f.value)}" placeholder="${esc(hint)}">`}
            <span class="block text-xs text-slate-500 mt-1">${esc(hint)} · env: <code>${env}</code></span></label>`; }).join('')}
        <div class="md:col-span-2 flex flex-wrap items-end gap-2 pt-2 border-t border-slate-100">
          <button class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">Save E-Way config</button>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Test login with client</span><select data-tclient class="h-11 rounded-xl border border-slate-300 px-2 bg-white">${clients.map((c) => `<option value="${esc(c.id)}">${esc(c.business_name)}</option>`).join('') || '<option value="">No clients</option>'}</select></label>
          <button type="button" data-test class="${PK.cls.btn} bg-white border border-slate-300">Test connection</button>
          <span data-res class="text-sm"></span>
        </div>
      </form>`;
    const f = box.querySelector('form'), res = box.querySelector('[data-res]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const settings = {};
      for (const [k] of EWB_UI) { const el = f.elements[k]; if (el && !el.disabled) settings[k] = el.value; }
      try { await PK.api('admin', { action: 'ewb_config_set', settings }); PK.toast('E-Way config save ho gaya'); ewbConfigSection(box); }
      catch (x) { res.className = 'text-sm text-red-700'; res.textContent = x.message; }
    };
    box.querySelector('[data-test]').onclick = async () => {
      res.className = 'text-sm text-slate-500'; res.textContent = 'Testing…';
      try { const r = await PK.api('admin', { action: 'ewb_test', client_id: box.querySelector('[data-tclient]').value }); res.className = 'text-sm text-emerald-700 font-semibold'; res.textContent = '✓ ' + r.detail; }
      catch (x) { res.className = 'text-sm text-red-700'; res.textContent = '✕ ' + x.message; }
    };
  }

  /* ---------- Delete client (logins + every record) ---------- */
  function deleteClient(c, login, staffN) {
    if (!c) return;
    const m = PK.modal({ title: `Delete client – ${c.business_name}`, body: `
      <form class="space-y-3">
        <div class="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">
          Yeh <b>hamesha ke liye</b> delete karega: client, owner login${login ? ` (<span class="font-mono">${esc(login.login_id)}</span>)` : ''}, ${nf(staffN)} staff login, sab bills, payments, items, parties, warehouses aur E-Way API login. Wapas nahi aayega.
        </div>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Confirm karne ke liye business name likhiye: <b>${esc(c.business_name)}</b></span>
          <input name="confirm" autocomplete="off" class="${PK.cls.input}"></label>
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-red-600 text-white hover:bg-red-700" disabled>Delete permanently</button>
      </form>` });
    const f = m.el.querySelector('form'), btn = f.querySelector('button'), err = m.el.querySelector('[data-err]');
    f.elements.confirm.oninput = () => (btn.disabled = f.elements.confirm.value.trim().toLowerCase() !== c.business_name.trim().toLowerCase());
    f.onsubmit = async (e) => {
      e.preventDefault(); btn.disabled = true; btn.textContent = 'Deleting…';
      try {
        const r = await PK.api('admin', { action: 'client_delete', client_id: c.id, confirm: f.elements.confirm.value });
        if (String(PK.state.clientId) === String(c.id)) { PK.state.clientId = null; PK.state.support = false; try { localStorage.removeItem('pk.client'); } catch (x) {} }
        await PK.loadClients(); PK.renderChrome();
        m.close(); PK.toast(`${c.business_name} delete ho gaya (${r.removed.logins} login, ${r.removed.bills || 0} bills)`); PK.show('admin');
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; btn.textContent = 'Delete permanently'; }
    };
  }

  /* ---------- Client login manager (only admin creates / changes IDs & passwords) ---------- */
  const genPassword = () => { const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; return Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => cs[x % cs.length]).join(''); };
  const suggestId = (c) => String(c.business_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 24) || 'client';

  function credentialCard(id, pw, c) {
    const text = `Pree Khata login – ${c.business_name}\nWebsite: ${location.origin}\nUser ID: ${id}\nPassword: ${pw}`;
    return `<div class="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-1">
      <div class="text-sm font-bold text-emerald-900">Login details — abhi copy kar lijiye, password dobara nahi dikhega</div>
      <div class="font-mono text-sm">User ID: <b>${esc(id)}</b></div><div class="font-mono text-sm">Password: <b>${esc(pw)}</b></div>
      <div class="flex gap-2 pt-2 flex-wrap"><button type="button" data-copycred class="${PK.cls.btnSm} bg-white border border-emerald-300">Copy</button>
      <a class="${PK.cls.btnSm} bg-wa text-white" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Send on WhatsApp</a></div></div>`;
  }
  function bindCopy(el, id, pw, c) {
    const b = el.querySelector('[data-copycred]');
    if (b) b.onclick = async () => { try { await navigator.clipboard.writeText(`Pree Khata login – ${c.business_name}\nWebsite: ${location.origin}\nUser ID: ${id}\nPassword: ${pw}`); b.textContent = 'Copied ✓'; } catch (x) { b.textContent = 'Copy blocked'; } };
  }

  function loginManager(c, login) {
    if (!login) {
      const m = PK.modal({ title: `Create login – ${c.business_name}`, body: `
        <form class="space-y-3">
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Owner ka naam (bill par dikhega)</span><input name="dname" maxlength="40" class="${PK.cls.input}" value="${esc(c.owner_name || '')}"></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">User ID</span><input name="lid" required class="${PK.cls.input} font-mono lowercase" value="${esc(suggestId(c))}"><span class="text-xs text-slate-500">3–32 letters/numbers, . _ - allowed</span></label>
          <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span><div class="flex gap-2"><input name="pw" required minlength="8" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div></label>
          <p data-err class="text-sm text-red-700 hidden"></p><div data-out></div>
          <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Create login</button>
        </form>` });
      const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
      m.el.querySelector('[data-gen]').onclick = () => (f.elements.pw.value = genPassword());
      f.onsubmit = async (e) => {
        e.preventDefault();
        const id = f.elements.lid.value.trim().toLowerCase(), pw = f.elements.pw.value;
        const btn = f.querySelector('button:last-of-type'); btn.disabled = true; err.classList.add('hidden');
        try {
          await PK.api('admin', { action: 'login_create', client_id: c.id, login_id: id, password: pw, display_name: f.elements.dname.value.trim() });
          m.el.querySelector('[data-out]').innerHTML = credentialCard(id, pw, c); bindCopy(m.el, id, pw, c);
          btn.textContent = 'Done'; btn.onclick = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); }; btn.disabled = false;
          f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); };
          PK.toast('Login ban gaya');
        } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
      };
      return;
    }
    const m = PK.modal({ title: `Login – ${c.business_name}`, body: `
      <div class="space-y-4">
        <div class="flex items-center gap-2"><span class="font-mono font-bold">${esc(login.login_id)}</span>${login.disabled ? PK.badge('red', 'Disabled') : PK.badge('green', 'Active')}</div>
        <form data-f="pw" class="space-y-2"><div class="text-sm font-bold text-slate-600">Reset password</div>
          <div class="flex gap-2"><input name="pw" minlength="8" required class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div>
          <button class="${PK.cls.btn} w-full bg-ink text-white">Set new password</button><div data-out></div></form>
        <form data-f="id" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">Change User ID</div>
          <input name="lid" required class="${PK.cls.input} font-mono lowercase" value="${esc(login.login_id)}">
          <button class="${PK.cls.btn} w-full bg-slate-100 hover:bg-slate-200">Save new User ID</button></form>
        <div class="flex gap-2 pt-3 border-t border-slate-200 flex-wrap">
          <button data-toggle class="${PK.cls.btn} flex-1 ${login.disabled ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}">${login.disabled ? 'Enable login' : 'Disable login'}</button>
          <button data-del class="${PK.cls.btn} bg-red-50 text-red-700 hover:bg-red-100">Delete login</button>
        </div>
        <p data-err class="text-sm text-red-700 hidden"></p>
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]');
    const fail = (x) => { err.textContent = x.message; err.classList.remove('hidden'); };
    const fp = el.querySelector('[data-f="pw"]'), fi = el.querySelector('[data-f="id"]');
    el.querySelector('[data-gen]').onclick = () => (fp.elements.pw.value = genPassword());
    fp.onsubmit = async (e) => {
      e.preventDefault(); const pw = fp.elements.pw.value;
      try { await PK.api('admin', { action: 'login_password', user_id: login.user_id, password: pw }); fp.querySelector('[data-out]').innerHTML = credentialCard(login.login_id, pw, c); bindCopy(fp, login.login_id, pw, c); PK.toast('Password badal gaya'); }
      catch (x) { fail(x); }
    };
    fi.onsubmit = async (e) => {
      e.preventDefault();
      try { await PK.api('admin', { action: 'login_rename', user_id: login.user_id, login_id: fi.elements.lid.value.trim().toLowerCase() }); m.close(); PK.toast('User ID badal gaya'); PK.show('admin'); }
      catch (x) { fail(x); }
    };
    el.querySelector('[data-toggle]').onclick = async () => {
      try { await PK.api('admin', { action: login.disabled ? 'login_enable' : 'login_disable', user_id: login.user_id }); m.close(); PK.toast(login.disabled ? 'Login chalu' : 'Login band kar diya'); PK.show('admin'); }
      catch (x) { fail(x); }
    };
    const del = el.querySelector('[data-del]');
    del.onclick = async () => {
      if (!(await PK.confirm({ title: 'Delete owner login?', html: `Login <b class="font-mono">${esc(login.login_id)}</b> hat jayega (client ka data bana rahega).` }))) return;
      try { await PK.api('admin', { action: 'login_delete', user_id: login.user_id }); m.close(); PK.toast('Login delete ho gaya'); PK.show('admin'); }
      catch (x) { fail(x); }
    };
  }

  /* ---------- Admin Accounts ---------- */
  function adminCreate() {
    const m = PK.modal({ title: 'Naya Admin / Add Admin', body: `
      <form class="space-y-3">
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Naam</span><input name="dname" required maxlength="40" class="${PK.cls.input}"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Admin ID (email ya username)</span><input name="lid" required autocapitalize="none" class="${PK.cls.input} font-mono" placeholder="name@gmail.com ya pree.admin2"></label>
        <label class="block"><span class="block text-sm font-semibold text-slate-600 mb-1">Password</span><div class="flex gap-2"><input name="pw" required minlength="8" class="${PK.cls.input} font-mono" value="${genPassword()}"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div></label>
        <p class="text-xs text-slate-500">Naye admin ko bhi sab clients ka poora access milega.</p>
        <p data-err class="text-sm text-red-700 hidden"></p><div data-out></div>
        <button type="submit" class="${PK.cls.btn} w-full bg-ink text-white">Create admin</button>
      </form>` });
    const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
    m.el.querySelector('[data-gen]').onclick = () => (f.elements.pw.value = genPassword());
    f.onsubmit = async (e) => {
      e.preventDefault();
      const id = f.elements.lid.value.trim().toLowerCase(), pw = f.elements.pw.value;
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true; err.classList.add('hidden');
      try {
        await PK.api('admin', { action: 'admin_create', login_id: id, password: pw, display_name: f.elements.dname.value.trim() });
        m.el.querySelector('[data-out]').innerHTML = credentialCard(id, pw, { business_name: 'Admin' }); bindCopy(m.el, id, pw, { business_name: 'Admin' });
        btn.textContent = 'Done'; btn.disabled = false;
        f.onsubmit = (ev) => { ev.preventDefault(); m.close(); PK.show('admin'); };
        PK.toast('Admin ban gaya');
      } catch (x) { err.textContent = x.message; err.classList.remove('hidden'); btn.disabled = false; }
    };
  }

  function adminManage(a, total) {
    const m = PK.modal({ title: a.self ? 'Mera admin account' : `Admin – ${a.display_name || a.login_id}`, body: `
      <div class="space-y-4">
        <form data-f="name" class="space-y-2"><div class="text-sm font-bold text-slate-600">Naam (bills par dikhega)</div>
          <div class="flex gap-2"><input name="dname" maxlength="40" class="${PK.cls.input}" value="${esc(a.display_name || '')}"><button class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Save</button></div></form>
        <form data-f="id" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">Admin ID (email ya username)</div>
          <input name="lid" required autocapitalize="none" class="${PK.cls.input} font-mono" value="${esc(a.login_id)}">
          <button class="${PK.cls.btn} w-full bg-slate-100 hover:bg-slate-200">Save new Admin ID</button></form>
        <form data-f="pw" class="space-y-2 pt-3 border-t border-slate-200"><div class="text-sm font-bold text-slate-600">${a.self ? 'Mera password badlo' : 'Reset password'}</div>
          <div class="flex gap-2"><input name="pw" minlength="8" required class="${PK.cls.input} font-mono" value="${a.self ? '' : genPassword()}" placeholder="min 8 characters"><button type="button" data-gen class="${PK.cls.btnSm} bg-slate-100">New</button></div>
          <button class="${PK.cls.btn} w-full bg-ink text-white">Set password</button><div data-out></div></form>
        ${!a.self && total > 1 ? '<div class="pt-3 border-t border-slate-200"><button data-del class="' + PK.cls.btn + ' w-full bg-red-50 text-red-700 hover:bg-red-100">Delete this admin</button></div>' : ''}
        <p data-err class="text-sm text-red-700 hidden"></p>
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]');
    const fail = (x) => { err.textContent = x.message; err.classList.remove('hidden'); };
    const fn = el.querySelector('[data-f="name"]'), fi = el.querySelector('[data-f="id"]'), fp = el.querySelector('[data-f="pw"]');
    fn.onsubmit = async (e) => {
      e.preventDefault();
      try { await PK.api('admin', { action: 'admin_update', user_id: a.user_id, display_name: fn.elements.dname.value.trim() });
        if (a.self) PK.state.profile.display_name = fn.elements.dname.value.trim();
        m.close(); PK.renderChrome(); PK.toast('Naam save ho gaya'); PK.show('admin'); } catch (x) { fail(x); }
    };
    fi.onsubmit = async (e) => {
      e.preventDefault();
      const id = fi.elements.lid.value.trim().toLowerCase();
      try {
        await PK.api('admin', { action: 'admin_rename', user_id: a.user_id, login_id: id });
        m.close();
        if (a.self) { PK.toast(`Admin ID badal gaya — ab "${id}" se login kariye`); setTimeout(() => PK.auth.logout(), 1200); }
        else { PK.toast('Admin ID badal gaya'); PK.show('admin'); }
      } catch (x) { fail(x); }
    };
    el.querySelector('[data-gen]').onclick = () => (fp.elements.pw.value = genPassword());
    fp.onsubmit = async (e) => {
      e.preventDefault(); const pw = fp.elements.pw.value;
      try {
        await PK.api('admin', { action: 'admin_password', user_id: a.user_id, password: pw });
        if (a.self) { m.close(); PK.toast('Aapka password badal gaya'); }
        else { el.querySelector('[data-out]').innerHTML = credentialCard(a.login_id, pw, { business_name: 'Admin' }); bindCopy(el, a.login_id, pw, { business_name: 'Admin' }); PK.toast('Password reset ho gaya'); }
      } catch (x) { fail(x); }
    };
    const del = el.querySelector('[data-del]');
    if (del) del.onclick = async () => {
      if (!(await PK.confirm({ title: 'Delete admin?', html: `Admin <b class="font-mono">${esc(a.login_id)}</b> ka access hamesha ke liye hat jayega.` }))) return;
      try { await PK.api('admin', { action: 'admin_delete', user_id: a.user_id }); m.close(); PK.toast('Admin delete ho gaya'); PK.show('admin'); } catch (x) { fail(x); }
    };
  }

  /* ---------- Your own brand (app_settings) ---------- */
  function brandManager() {
    logoManager({
      title: 'Aapka logo / Your brand', current: PK.state.brand.logo_url, nameField: PK.state.brand.brand_name || 'Pree Khata',
      save: async (url, name) => {
        const patch = { logo_url: url, updated_at: new Date().toISOString() };
        if (name) patch.brand_name = name;
        const rows = await PK.db.run(PK.sb.from('app_settings').update(patch).eq('id', 1).select('id'));
        if (!rows.length) { PK.toast('Save blocked — run supabase/setup.sql first', 'error'); throw new Error('blocked'); }
        Object.assign(PK.state.brand, patch);
        PK.renderChrome();
        PK.toast(url ? 'Aapka logo save ho gaya' : 'Logo hata diya');
      },
    });
  }

  /* ---------- Logo manager ---------- */
  function resizeToDataURL(file, max = 256) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('Sirf image file chuniye (PNG, JPG, SVG, WebP)'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('File padh nahi paye'));
      reader.onload = () => {
        const src = reader.result;
        if (file.type === 'image/svg+xml') { if (src.length > 150000) return reject(new Error('SVG bahut badi hai (150 KB max)')); return resolve(src); }
        const img = new Image();
        img.onerror = () => reject(new Error('Image khul nahi payi'));
        img.onload = () => {
          const s = Math.min(1, max / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, w, h);
          let out = cv.toDataURL('image/png');
          if (out.length > 120000) {
            const cv2 = document.createElement('canvas'); cv2.width = w; cv2.height = h;
            const c2 = cv2.getContext('2d'); c2.fillStyle = '#fff'; c2.fillRect(0, 0, w, h); c2.drawImage(img, 0, 0, w, h);
            out = cv2.toDataURL('image/jpeg', 0.85);
          }
          resolve(out);
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });
  }

  /** opts: { title, current, nameField?, save(url|null, name?) } */
  function logoManager(opts) {
    let pending = opts.current || null;
    const m = PK.modal({ title: opts.title, body: `
      <div class="flex items-center gap-4 mb-4">
        <div data-prev class="w-28 h-28 rounded-2xl border border-dashed border-slate-300 grid place-items-center bg-slate-50 overflow-hidden"></div>
        <div class="text-sm text-slate-600">Bill, WhatsApp header aur E-Way slip par yahi logo dikhega. Square logo best rahega.</div>
      </div>
      ${opts.nameField !== undefined ? `<label class="block mb-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Brand name</span><input data-name maxlength="40" class="${PK.cls.input}" value="${esc(opts.nameField)}"></label>` : ''}
      <label class="block mb-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Upload from computer / phone</span>
        <input type="file" accept="image/*" data-file class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-4 file:py-2.5 file:font-semibold file:text-emerald-800"></label>
      <div class="text-center text-xs text-slate-400 my-2">— ya —</div>
      <label class="block mb-3"><span class="block text-sm font-semibold text-slate-600 mb-1">Image URL (https://…)</span>
        <div class="flex gap-2"><input data-url class="${PK.cls.input}" placeholder="https://example.com/logo.png" value="${esc(opts.current && opts.current.startsWith('https://') ? opts.current : '')}"><button type="button" data-useurl class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Preview</button></div></label>
      <p data-err class="text-sm text-red-700 hidden mb-2"></p>
      <div class="flex flex-wrap gap-2">
        <button data-save class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark flex-1">${opts.current ? 'Update' : 'Save'}</button>
        ${opts.current ? `<button data-remove class="${PK.cls.btn} bg-red-50 text-red-700 hover:bg-red-100">Remove Logo</button>` : ''}
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]'), prev = el.querySelector('[data-prev]');
    const showErr = (t) => { err.textContent = t; err.classList.toggle('hidden', !t); };
    const nameVal = () => { const n = el.querySelector('[data-name]'); return n ? n.value.trim() : undefined; };
    const draw = () => {
      prev.innerHTML = pending ? `<img src="${esc(pending)}" alt="Logo preview" class="max-w-full max-h-full object-contain">` : '<span class="text-xs text-slate-400">No logo</span>';
      const img = prev.querySelector('img'); if (img) img.onerror = () => showErr('Yeh image load nahi hui — URL check kariye');
    };
    draw();
    el.querySelector('[data-file]').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      showErr('');
      try { pending = await resizeToDataURL(file); draw(); } catch (x) { showErr(x.message); }
    };
    el.querySelector('[data-useurl]').onclick = () => {
      const v = el.querySelector('[data-url]').value.trim();
      if (!/^https:\/\/\S+$/i.test(v)) return showErr('URL https:// se shuru hona chahiye');
      showErr(''); pending = v; draw();
    };
    el.querySelector('[data-save]').onclick = async (e) => {
      if (!pending && opts.nameField === undefined) return showErr('Pehle image upload kariye ya URL daaliye');
      e.target.disabled = true;
      try { await opts.save(pending, nameVal()); m.close(); PK.show('admin'); }
      catch (x) { e.target.disabled = false; }
    };
    const rm = el.querySelector('[data-remove]');
    if (rm) rm.onclick = async () => {
      rm.disabled = true;
      try { await opts.save(null, nameVal()); m.close(); PK.show('admin'); }
      catch (x) { rm.disabled = false; }
    };
  }
})(window.PK);
