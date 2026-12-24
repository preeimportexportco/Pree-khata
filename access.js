/* =====================================================================
   Pree Khata — access.js  (v8)  ·  "Access" menu (Super Admin + Shop Owner)
   • Plan + AI wallet summary (owner sees own; wallet is managed only by Super Admin)
   • Invoice series: prefix (GT-), digits, start number → next number preview
   • Users & permissions: Edit bills / Delete bills switches per login ID
     (Super Admin: owners + staff · Owner: own staff) — for bills WITHOUT an E-Way Bill
   • Active devices: who is logged in where (device name, OS, browser, model, IP),
     how many devices per ID, Remove (force logout) / Block — then "Create New Password" pop-up
   • Super Admin only: 2-step status, protected emails, trusted devices, test email, security log
   ===================================================================== */
(function (PK) {
  'use strict';
  let acTimer = null, acBusy = false;   // v23.1: the single 30-second refresh of the Access page
  const { esc, rs, nf, num } = PK.u;
  const AC = { shop: '' };
  const ago = (t) => { const s = Math.max(0, (Date.now() - new Date(t)) / 1000); return s < 90 ? 'abhi' : s < 3600 ? `${Math.round(s / 60)} min pehle` : s < 86400 ? `${Math.round(s / 3600)} ghante pehle` : PK.u.fmtDate(t); };
  const sw = (on, attrs, disabled, label) => `<button type="button" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${attrs} ${disabled ? 'disabled' : ''} class="w-12 h-7 rounded-full relative transition ${on ? 'bg-wa' : 'bg-slate-300'} disabled:opacity-50"><span class="absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? 'left-6' : 'left-1'}"></span></button>`;
  const roleBadge = (r) => PK.badge(r === 'admin' ? 'red' : r === 'client' ? 'blue' : 'gray', PK.roleLabel(r));

  PK.register('access', {
    managersOnly: true,
    async render(root, opts = {}) {
      if (!PK.canManageStaff()) { root.innerHTML = ''; return; }
      const embed = !!opts.embed;                 // v8: inside Super Admin → Admin Accounts
      const admin = PK.isAdmin();
      if (admin && PK.state.clientId) AC.shop = String(PK.state.clientId);
      const c = admin ? (AC.shop ? PK.state.clients.find((x) => String(x.id) === AC.shop) : null) : PK.client();
      const scope = admin ? (AC.shop || undefined) : undefined;
      // v7: safe even when branding.js (PK.plans) is missing on an old cached page
      const PL = PK.plans || { quote: () => null, cardHTML: () => '', aiFee: () => 0.118,
        initials: (n) => String(n || '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || 'PK' };
      root.innerHTML = '<div class="py-16 text-center text-slate-400">Loading Access…</div>';
      let users = [], sessions = [], blocked = [], sec = null, log = [], loadErr = '', me = null;
      const load = async () => {
        const calls = [PK.api('security', { action: 'users', client_id: scope }), PK.api('security', { action: 'sessions', client_id: scope }), PK.api('security', { action: 'blocked', client_id: scope })];
        if (admin) calls.push(PK.api('security', { action: 'status' }), PK.api('security', { action: 'log' }));
        return Promise.all(calls);
      };
      try {
        let r = await load();
        // this login is not registered yet (e.g. logged in before the database update) → register, then reload once
        if (r[1] && r[1].me_missing && PK.sec && PK.sec.ensure) { await PK.sec.ensure(); r = await load(); }
        users = r[0].users || []; sessions = r[1].sessions || []; blocked = r[2].blocked || []; me = r[1].me || null;
        if (admin) { sec = r[3]; log = (r[4] && r[4].log) || []; }
      } catch (e) { loadErr = e.message; }
      // "Yeh device" always visible (the shop filter hides the Super Admin's own login)
      const meShown = !!me && !sessions.some((x) => x.id === me.id);
      const shopName = (id) => (PK.state.clients.find((x) => String(x.id) === String(id)) || {}).business_name || '';
      const perShop = !c;
      const devCount = {}; for (const s of sessions) devCount[s.user_id] = (devCount[s.user_id] || 0) + 1;
      const shopUsers = c ? users.filter((u) => String(u.client_id) === String(c.id)) : [];
      const quote = c ? PL.quote(c, Math.max(1, shopUsers.length)) : null;

      root.innerHTML = `<div class="space-y-5">
        <div class="flex flex-wrap items-end justify-between gap-3">
          ${embed ? '<p class="text-sm text-slate-500">Sab logins, permissions, active devices, 2-step aur security log</p>' : `<div><h1 class="font-head text-3xl sm:text-4xl font-extrabold leading-none">Access</h1>
            <p class="text-sm text-slate-500 mt-1">${admin ? 'Sab logins, permissions aur active devices' : `${esc(c ? c.business_name : '')} · aapke aur staff ke logins`}</p></div>`}
          ${admin ? `<label class="flex items-center gap-2 text-sm"><span class="font-semibold text-slate-600">Shop</span><select id="ac-shop" class="h-10 border border-slate-300 rounded-lg px-2 bg-white"><option value="">Sab (Admin + sab shops)</option>${PK.state.clients.map((x) => `<option value="${esc(x.id)}" ${String(x.id) === AC.shop ? 'selected' : ''}>${esc(x.business_name)}</option>`).join('')}</select></label>` : ''}
        </div>
        ${loadErr ? `<div class="${PK.cls.card} p-4 !bg-amber-50 !border-amber-300 text-sm text-amber-900"><b>Access load nahi hua:</b> ${esc(loadErr)}<div class="mt-1">Agar "does not exist" likha hai to Supabase mein <code>supabase/v6-upgrade.sql</code> chalaiye. <button data-check class="underline font-semibold">Server check</button></div></div>` : ''}

        ${c ? `<div class="grid lg:grid-cols-2 gap-3">
          <section class="${PK.cls.card} p-4 space-y-3">
            <h2 class="font-head text-lg font-bold">Plan &amp; AI wallet</h2>
            ${quote ? `<div class="grid sm:grid-cols-2 gap-3 items-start">${PL.cardHTML(quote.plan, true, true)}
              <div class="space-y-1 text-sm"><div class="flex justify-between"><span class="text-slate-500">Users (owner + staff)</span><b>${nf(quote.users)}</b></div>
                <div class="flex justify-between"><span class="text-slate-500">${nf(quote.users)} × ₹${esc(num(quote.plan.price))}</span><b>${rs(quote.base)}</b></div>
                <div class="flex justify-between"><span class="text-slate-500">GST ${esc(num(quote.plan.gst))}%</span><b>${rs(quote.gst)}</b></div>
                <div class="flex justify-between border-t border-slate-200 pt-1 text-base"><span class="font-semibold">Har mahina</span><b>${rs(quote.total)}</b></div>
                ${c.wallet_balance !== undefined ? `<div class="mt-3 rounded-xl ${num(c.wallet_balance) < PL.aiFee(c) * 20 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'} border p-3"><div class="text-xs text-slate-500">AI wallet (chat + mic)</div><div class="font-head text-2xl font-extrabold">${rs(c.wallet_balance)}</div><div class="text-xs text-slate-600">₹${PL.aiFee(c)} har AI message · ~${nf(Math.floor(num(c.wallet_balance) / (PL.aiFee(c) || 1)))} message baaki${admin ? '' : '<br>Recharge: Pree Khata team se sampark kariye'}</div>${admin ? `<button data-wallet class="${PK.cls.btnSm} bg-white border border-slate-300 mt-2">Manage wallet</button>` : ''}</div>` : ''}</div></div>` : ''}
          </section>
          <section class="${PK.cls.card} p-4 space-y-3">
            <h2 class="font-head text-lg font-bold">Invoice series</h2>
            <p class="text-sm text-slate-500">Har naya bill agla number lega — jaise <b class="font-mono">${esc((c.invoice_prefix ?? (PL.initials(c.business_name) + '-')))}${'0'.repeat(Math.max(0, num(c.invoice_pad || 4) - 1))}1${esc(c.invoice_suffix || '')}</b>, …2, …3. Bina E-Way Bill wala bill delete ho to uska number agle bill ko milta hai; E-Way Bill wale bill ka number retire ho jata hai.</p>
            <form id="ac-series" class="space-y-2">
              <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Agla bill number jaisa chahiye waisa likho <span class="font-normal">(jaise K/Bag/508 · 508/24-25 · INV 2024 #0012)</span></span><input name="full" maxlength="30" autocomplete="off" spellcheck="false" class="${PK.cls.input} font-mono" placeholder="K/Bag/508"></label>
              <div data-pick class="hidden flex flex-wrap items-center gap-1.5 text-xs"></div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Number se pehle</span><input name="prefix" maxlength="20" autocomplete="off" spellcheck="false" class="${PK.cls.input} font-mono" value="${esc(c.invoice_prefix ?? (PL.initials(c.business_name) + '-'))}"></label>
                <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Digits</span><select name="pad" class="${PK.cls.input}">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option ${num(c.invoice_pad || 4) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
                <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Start from</span><input name="start" type="number" min="1" class="${PK.cls.input}" value="${esc(c.invoice_start || 1)}"></label>
                <label class="block"><span class="block text-xs font-semibold text-slate-500 mb-1">Number ke baad</span><input name="suffix" maxlength="20" autocomplete="off" spellcheck="false" class="${PK.cls.input} font-mono" value="${esc(c.invoice_suffix || '')}" placeholder="(kuch nahi)"></label>
              </div>
              <div class="flex flex-wrap items-center gap-2"><span class="text-sm">Agla bill: <b class="font-mono whitespace-pre-wrap" data-next>…</b></span><button class="${PK.cls.btnSm} bg-wa text-white hover:bg-wa-dark ml-auto">Save series</button></div>
              <p data-warn class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 hidden"></p>
              <p data-err class="text-sm text-red-700 hidden"></p>
            </form>
          </section></div>` : ''}

        <section class="${PK.cls.card} p-3 sm:p-5">
          <div class="flex flex-wrap items-center gap-2 mb-1"><h2 class="font-head text-xl font-bold mr-auto">Users &amp; bill permissions</h2>${!admin ? `<button data-go-staff class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">+ Staff login</button>` : ''}</div>
          <p class="text-xs text-slate-500 mb-3">Edit / Delete switches bina E-Way Bill wale bills ke liye hain. E-Way Bill ban jane ke baad bill lock ho jata hai (sirf Vehicle No. / Transport ID badal sakte hain). ${admin ? 'Super Admin ke paas hamesha poori permission hai.' : 'Aapki apni permission sirf Super Admin badal sakta hai.'}</p>
          <div class="overflow-x-auto">${users.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">
            <th class="${PK.cls.th}">Login ID</th><th class="${PK.cls.th}">Role</th>${perShop ? `<th class="${PK.cls.th}">Shop</th>` : ''}<th class="${PK.cls.th}">Edit bills</th><th class="${PK.cls.th}">Delete bills</th><th class="${PK.cls.th} text-right">Active devices</th><th></th></tr></thead>
            <tbody>${users.map((u) => { const canSet = u.role !== 'admin' && (admin || u.role === 'staff'); return `<tr class="border-b border-slate-100">
              <td class="${PK.cls.td}"><div class="font-mono font-semibold">${esc(u.login_id)}</div><div class="text-xs text-slate-500">${esc(u.display_name || '')} ${u.is_me ? PK.badge('blue', 'You') : ''} ${u.disabled ? PK.badge('red', 'Disabled') : ''}</div></td>
              <td class="${PK.cls.td}">${roleBadge(u.role)}</td>
              ${perShop ? `<td class="${PK.cls.td} text-xs">${esc(shopName(u.client_id) || '—')}</td>` : ''}
              <td class="${PK.cls.td}">${u.role === 'admin' ? '<span class="text-xs text-slate-500">Always</span>' : sw(u.edit, `data-perm="edit" data-uid="${esc(u.user_id)}" data-val="${u.edit ? 1 : 0}"`, !canSet, `Edit bills ${u.login_id}`)}</td>
              <td class="${PK.cls.td}">${u.role === 'admin' ? '<span class="text-xs text-slate-500">Always</span>' : sw(u.del, `data-perm="del" data-uid="${esc(u.user_id)}" data-val="${u.del ? 1 : 0}"`, !canSet, `Delete bills ${u.login_id}`)}</td>
              <td class="${PK.cls.td} text-right"><span class="inline-flex items-center gap-1 font-bold ${devCount[u.user_id] ? 'text-emerald-700' : 'text-slate-400'}">${devCount[u.user_id] ? '<span class="w-2 h-2 rounded-full bg-emerald-500"></span>' : ''}${nf(devCount[u.user_id] || 0)}</span></td>
              <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5 flex-wrap">
                ${devCount[u.user_id] && !u.is_me ? `<button data-kickall="${esc(u.user_id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100 whitespace-nowrap">Logout all</button>` : ''}
                ${(admin || u.role === 'staff' || u.is_me) ? `<button data-newpass="${esc(u.user_id)}" class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200 whitespace-nowrap">New password</button>` : ''}</div></td></tr>`; }).join('')}</tbody></table>` : '<p class="text-sm text-slate-500 py-4">Koi login nahi.</p>'}</div>
        </section>

        <section class="${PK.cls.card} p-3 sm:p-5">
          <div class="flex flex-wrap items-center gap-2 mb-1"><h2 class="font-head text-xl font-bold mr-auto">Active devices <span class="text-base font-semibold text-slate-400">${nf(sessions.length)}</span></h2><button data-refresh class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">↻ Refresh</button></div>
          <p class="text-xs text-slate-500 mb-3">Browser privacy ki wajah se phone / laptop ka asli naam nahi milta — OS, browser aur model apne aap dikhte hain; ✎ dabakar naam rakhiye (jaise "Kunika's Dell Laptop"). 12 ghante use na ho to login apne aap expire.</p>
          ${meShown ? `<div class="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm flex flex-wrap items-center gap-2"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span><b>Yeh device</b> · ${esc(me.device_label || PK.sec.autoLabel(me))} <span class="text-slate-500">${esc([me.os, me.browser, me.model].filter(Boolean).join(' · '))}</span> · <span class="font-mono">${esc(me.login_id || '')}</span>${c ? ` <span class="text-xs text-slate-500">(neeche sirf <b>${esc(c.business_name)}</b> ke logins dikh rahe hain)</span>` : ''}</div>` : ''}
          <div class="overflow-x-auto">${sessions.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-slate-200">
            <th class="${PK.cls.th}">Device</th><th class="${PK.cls.th}">Login</th>${perShop ? `<th class="${PK.cls.th}">Shop</th>` : ''}${admin ? `<th class="${PK.cls.th}">IP</th>` : ''}<th class="${PK.cls.th}">Login time</th><th class="${PK.cls.th}">Last active</th><th></th></tr></thead>
            <tbody>${sessions.map((s) => `<tr class="border-b border-slate-100 align-top">
              <td class="${PK.cls.td}"><div class="flex items-center gap-1.5"><span class="font-semibold">${esc(s.device_label || PK.sec.autoLabel(s))}</span><button data-label="${esc(s.id)}" class="w-7 h-7 rounded-md hover:bg-slate-100" aria-label="Device ka naam badlo">✎</button>${s.is_me ? PK.badge('green', 'Yeh device') : ''}</div>
                <div class="text-xs text-slate-500">${esc([s.os, s.browser, s.model].filter(Boolean).join(' · ') || '—')}</div></td>
              <td class="${PK.cls.td}"><div class="font-mono">${esc(s.login_id || '')}</div><div>${roleBadge(s.role)}${s.role === 'admin' ? (s.mfa_ok ? ' <span class="text-[11px] text-emerald-700">2-step ✓</span>' : ' <span class="text-[11px] text-amber-700">2-step pending</span>') : ''}</div></td>
              ${perShop ? `<td class="${PK.cls.td} text-xs">${esc(shopName(s.client_id) || (s.role === 'admin' ? 'Super Admin' : '—'))}</td>` : ''}
              ${admin ? `<td class="${PK.cls.td} text-xs font-mono">${esc(s.ip || '—')}</td>` : ''}
              <td class="${PK.cls.td} text-xs whitespace-nowrap">${esc(PK.u.fmtDate(s.created_at))}</td>
              <td class="${PK.cls.td} text-xs whitespace-nowrap">${s.online ? '<span class="inline-flex items-center gap-1 font-semibold text-emerald-700"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>Online</span>' : esc(ago(s.last_seen))}</td>
              <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-1.5">
                <button data-kick="${esc(s.id)}" class="${PK.cls.btnSm} bg-red-50 text-red-700 hover:bg-red-100">${s.is_me ? 'Logout' : 'Remove'}</button>
                ${s.is_me ? '' : `<button data-block="${esc(s.id)}" class="${PK.cls.btnSm} bg-ink text-white hover:bg-slate-700">Block</button>`}</div></td></tr>`).join('')}</tbody></table>` : `<p class="text-sm text-slate-500 py-4">${c ? `${esc(c.business_name)} ka koi login abhi active nahi hai.` : 'Koi active device nahi.'}${loadErr ? '' : ' <button data-refresh2 class="underline font-semibold">↻ Refresh</button>'}</p>`}</div>
          ${blocked.length ? `<div class="mt-4"><div class="text-sm font-bold mb-2">Blocked devices</div><div class="flex flex-wrap gap-2">${blocked.map((b) => `<span class="inline-flex items-center gap-2 rounded-full bg-slate-100 pl-3 pr-1 py-1 text-xs"><span>${esc(b.label || b.device_id.slice(0, 8))}</span><button data-unblock="${esc(b.device_id)}" class="rounded-full bg-white border border-slate-300 px-2 py-0.5 font-semibold">Unblock</button></span>`).join('')}</div></div>` : ''}
        </section>

        ${admin && sec ? `<section class="${PK.cls.card} p-3 sm:p-5 space-y-4">
          <div class="flex flex-wrap items-center gap-2"><h2 class="font-head text-xl font-bold mr-auto">Super Admin security</h2>
            <button data-testmail class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200" ${sec.mailer.configured ? '' : 'disabled'}>Send test email</button><button data-check class="${PK.cls.btnSm} bg-slate-100 hover:bg-slate-200">Server check</button></div>
          <div class="rounded-xl border p-3 text-sm ${sec.two_step ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}">
            ${sec.two_step ? `<b>2-step verification ON</b> · naye device se Super Admin login aur critical changes par code jata hai (sender: ${esc(sec.mailer.user || '')}).`
              : `<b>2-step verification OFF</b> — ${sec.emergency_off ? 'Vercel mein ADMIN_2STEP=off laga hai (sirf emergency ke liye). Use hatakar Redeploy kariye.' : 'email set nahi hai. Vercel → Environment Variables: <code>GMAIL_USER</code> + <code>GMAIL_APP_PASSWORD</code> (Gmail App Password), phir Redeploy.'}`}
          </div>
          <div class="grid lg:grid-cols-2 gap-4">
            <div><div class="text-sm font-bold mb-2">Protected owner emails <span class="font-normal text-slate-500">(codes + alerts in sab par)</span></div>
              <ul class="space-y-1.5">${sec.emails.map((e) => `<li class="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2"><span class="flex-1 min-w-0"><span class="font-semibold break-all">${esc(e.email)}</span><span class="block text-xs text-slate-500">${esc(e.label || '')} · added ${esc(PK.u.fmtDate(e.created_at))}</span></span>${sec.emails.length > 1 ? `<button data-premove="${esc(e.email)}" class="${PK.cls.btnSm} bg-red-50 text-red-700">Remove</button>` : ''}</li>`).join('')}</ul>
              <form id="ac-addmail" class="flex flex-wrap gap-2 mt-2"><input name="email" type="email" required class="${PK.cls.input} !h-10 flex-1 min-w-[180px]" placeholder="new@gmail.com"><input name="label" maxlength="60" class="${PK.cls.input} !h-10 w-36" placeholder="Label (optional)"><button class="${PK.cls.btnSm} bg-wa text-white h-10">+ Add</button></form>
              <p class="text-xs text-slate-500 mt-1">Add / remove karne ke liye maujooda protected email par aaya code chahiye.</p></div>
            <div><div class="text-sm font-bold mb-2">Mere trusted devices <span class="font-normal text-slate-500">(30 din bina code)</span></div>
              ${sec.trusted.length ? `<ul class="space-y-1.5">${sec.trusted.map((t) => `<li class="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"><span class="flex-1 min-w-0">${esc(t.label || 'Device')} ${t.device_id === sec.this_device ? PK.badge('green', 'Yeh device') : ''}<span class="block text-xs text-slate-500">till ${esc(PK.u.fmtDate(t.expires_at))}</span></span><button data-untrust="${esc(t.id)}" class="${PK.cls.btnSm} bg-slate-100">Remove</button></li>`).join('')}</ul>` : '<p class="text-sm text-slate-500">Koi nahi.</p>'}</div>
          </div>
          <details><summary class="cursor-pointer text-sm font-bold min-h-[36px]">Security log (last ${nf(log.length)})</summary>
            <div class="overflow-x-auto max-h-80 mt-2"><table class="w-full text-xs"><tbody>${log.map((l) => `<tr class="border-b border-slate-100"><td class="py-1.5 pr-2 whitespace-nowrap">${esc(PK.u.fmtDate(l.at))}</td><td class="py-1.5 pr-2 font-mono">${esc(l.login_id || '')}</td><td class="py-1.5 pr-2 font-semibold">${esc(l.action)}</td><td class="py-1.5 pr-2">${esc(l.detail || '')}</td><td class="py-1.5 pr-2 text-slate-500">${esc(l.device || '')}</td></tr>`).join('')}</tbody></table></div></details>
        </section>` : ''}
      </div>`;

      const again = () => (embed ? PK.views.access.render(root, opts) : PK.show('access'));
      const $ = (q) => root.querySelector(q);
      const userOf = (id) => users.find((u) => u.user_id === id);
      if ($('#ac-shop')) $('#ac-shop').onchange = (e) => { AC.shop = e.target.value; if (!embed && PK.state.clientId && AC.shop !== String(PK.state.clientId)) { PK.state.clientId = null; PK.state.support = false; PK.renderChrome(); } again(); };
      root.querySelectorAll('[data-check]').forEach((b) => (b.onclick = PK.serverCheck));
      if ($('[data-go-staff]')) $('[data-go-staff]').onclick = () => PK.show('staff');
      if ($('[data-wallet]')) $('[data-wallet]').onclick = () => PK.walletAdjust && PK.walletAdjust(c, again);
      $('[data-refresh]') && ($('[data-refresh]').onclick = again);
      $('[data-refresh2]') && ($('[data-refresh2]').onclick = again);

      // invoice series — v22.1: ANY format: text before + counting number + text after (K/Bag/508 · 508/24-25 · INV 2024 #0012)
      const sf = $('#ac-series');
      if (sf && c) {
        const next = $('[data-next]'), fe = sf.elements, er0 = sf.querySelector('[data-err]'), wn = sf.querySelector('[data-warn]'), pk = sf.querySelector('[data-pick]');
        const ewayOf = (v) => v.replace(/[^A-Za-z0-9/-]/g, '').slice(0, 16);
        const warn = (v) => {   // GST / E-Way Bill allow only A-Z 0-9 - / (16, not starting with 0) — say what the E-Way Bill will carry
          if (!v || /^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/.test(v)) return wn.classList.add('hidden');
          wn.textContent = `⚠ Bill par yahi number chhapega. Par GST / E-Way Bill mein sirf A-Z, 0-9, - aur / (16 akshar tak) maane jaate hain — E-Way Bill par yeh “${ewayOf(v) || '—'}” ban kar jayega.`;
          wn.classList.remove('hidden');
        };
        let typed = false;   // once the shop types, the server preview no longer overwrites the local one
        const preview = async () => { typed = false; try { const { data } = await PK.sb.rpc('pk_next_invoice', { p_client: String(c.id) }); if (!typed) { next.textContent = data ? data.invoice_no : '—'; warn(data && data.invoice_no); } } catch (e) { if (!typed) next.textContent = '—'; } };
        preview();
        const local = () => {
          typed = true;
          const d = Math.max(1, num(fe.pad.value) || 1), st = Math.max(1, Math.round(num(fe.start.value) || 1));
          const v = `${fe.prefix.value.replace(/^\s+/, '')}${String(st).padStart(d, '0')}${fe.suffix.value.replace(/\s+$/, '')}`;
          next.textContent = `${v}  (Save series dabaiye)`; warn(v);
        };
        const groups = (v) => { const out = []; const re = /\d+/g; let m; while ((m = re.exec(v))) if (m[0].length <= 8) out.push({ at: m.index, d: m[0] }); return out; };
        const use = (v, g, x) => {
          fe.prefix.value = v.slice(0, x.at); fe.pad.value = String(x.d.length); fe.start.value = String(Math.max(1, Number(x.d))); fe.suffix.value = v.slice(x.at + x.d.length);
          if (g.length > 1) {
            pk.innerHTML = `<span class="text-slate-500">Kaunsa number aage badhega?</span>${g.map((y, i) => `<button type="button" data-g="${i}" class="font-mono font-semibold rounded-full px-2.5 py-1 border ${y === x ? 'border-blue-300 bg-blue-50 text-wa' : 'border-slate-200 bg-white text-slate-600'}">${y === x ? '● ' : ''}${esc(y.d)}</button>`).join('')}`;
            pk.classList.remove('hidden');
            pk.querySelectorAll('[data-g]').forEach((bt) => (bt.onclick = () => use(v, g, g[Number(bt.dataset.g)])));
          } else pk.classList.add('hidden');
          local();
        };
        fe.full.oninput = () => {
          const v = fe.full.value.trim();
          er0.classList.add('hidden');
          if (!v) { pk.classList.add('hidden'); return preview(); }
          const g = groups(v);
          if (!g.length) { pk.classList.add('hidden'); er0.textContent = 'Isme koi number nahi hai — ginti ke liye kahin ek number chahiye (jaise K/Bag/1 ya Bill 1).'; er0.classList.remove('hidden'); return; }
          use(v, g, g.reduce((b, x) => (!b || x.d.length >= b.d.length ? x : b), null));   // longest number; equal → the last one
        };
        [fe.prefix, fe.pad, fe.start, fe.suffix].forEach((x) => x.addEventListener('input', () => { fe.full.value = ''; pk.classList.add('hidden'); local(); }));
        fe.pad.addEventListener('change', local);
        sf.onsubmit = async (e) => {
          e.preventDefault();
          er0.classList.add('hidden');
          const { data, error } = await PK.sb.rpc('pk_set_invoice_format', { p_client: String(c.id), p_prefix: fe.prefix.value, p_pad: num(fe.pad.value), p_start: Math.max(1, Math.round(num(fe.start.value) || 1)), p_suffix: fe.suffix.value });
          if (error) { er0.textContent = error.message; er0.classList.remove('hidden'); return; }
          await PK.loadClients(); PK.renderChrome(); PK.toast(`Series save · agla bill ${data.invoice_no}`); again();
        };
      }
      // permissions
      root.querySelectorAll('[data-perm]').forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        try { await PK.api('security', { action: 'perm_set', user_id: b.dataset.uid, [b.dataset.perm]: b.dataset.val !== '1' }); PK.toast('Permission update ho gayi'); again(); }
        catch (e) { PK.toast(e.message, 'error'); b.disabled = false; }
      }));
      // devices
      root.querySelectorAll('[data-label]').forEach((b) => (b.onclick = () => labelForm(sessions.find((s) => s.id === b.dataset.label), again)));
      const kick = async (id, block) => {
        const s = sessions.find((x) => x.id === id); if (!s) return;
        const ok = await PK.confirm({ title: block ? 'Device block karein?' : s.is_me ? 'Is device se logout?' : 'Device remove karein?', okLabel: block ? 'Block' : s.is_me ? 'Logout' : 'Remove',
          html: `<b>${esc(s.device_label || PK.sec.autoLabel(s))}</b><br>${esc(s.login_id)} (${esc(PK.roleLabel(s.role))})<br><br>${block ? 'Yeh device turant logout hoga aur is browser se dobara login nahi ho payega (jab tak Unblock na karein).' : 'Yeh device turant logout ho jayega.'}` });
        if (!ok) return;
        try {
          const r = await PK.api('security', { action: block ? 'block' : 'revoke', session_id: id });
          if (r.was_me) return PK.sec.kicked('kicked');
          PK.toast(block ? 'Device block ho gaya' : 'Device logout ho gaya');
          await PK.sec.passwordPopup(r);
          again();
        } catch (e) { PK.toast(e.message, 'error'); }
      };
      root.querySelectorAll('[data-kick]').forEach((b) => (b.onclick = () => kick(b.dataset.kick, false)));
      root.querySelectorAll('[data-block]').forEach((b) => (b.onclick = () => kick(b.dataset.block, true)));
      root.querySelectorAll('[data-kickall]').forEach((b) => (b.onclick = async () => {
        const u = userOf(b.dataset.kickall);
        if (!(await PK.confirm({ title: `${u.login_id} ke sab devices logout?`, okLabel: 'Logout all', html: `${nf(devCount[u.user_id] || 0)} device turant logout honge.` }))) return;
        try { const r = await PK.api('security', { action: 'revoke_user', user_id: u.user_id }); PK.toast(`${r.count} device logout`); await PK.sec.passwordPopup(r); again(); }
        catch (e) { PK.toast(e.message, 'error'); }
      }));
      root.querySelectorAll('[data-newpass]').forEach((b) => (b.onclick = async () => { const u = userOf(b.dataset.newpass); if (await PK.sec.passwordPopup(u)) again(); }));
      root.querySelectorAll('[data-unblock]').forEach((b) => (b.onclick = async () => { try { await PK.api('security', { action: 'unblock', device_id: b.dataset.unblock }); PK.toast('Unblock ho gaya'); again(); } catch (e) { PK.toast(e.message, 'error'); } }));
      // admin security
      if ($('[data-testmail]')) $('[data-testmail]').onclick = async () => { try { const r = await PK.api('security', { action: 'test_email' }); PK.toast(`Test email bheja: ${r.sent_to.join(', ')}`); } catch (e) { PK.toast(e.message, 'error'); } };
      root.querySelectorAll('[data-premove]').forEach((b) => (b.onclick = async () => {
        if (!(await PK.confirm({ title: 'Protected email hatayein?', html: `<b>${esc(b.dataset.premove)}</b> par ab codes / alerts nahi jayenge.`, okLabel: 'Remove' }))) return;
        try { await PK.api('security', { action: 'protected_remove', email: b.dataset.premove }); PK.toast('Email hata diya'); again(); } catch (e) { if (e.code !== 'OTP_CANCELLED') PK.toast(e.message, 'error'); }
      }));
      if ($('#ac-addmail')) $('#ac-addmail').onsubmit = async (e) => {
        e.preventDefault(); const f = e.target;
        try { await PK.api('security', { action: 'protected_add', email: f.elements.email.value.trim(), label: f.elements.label.value.trim() }); PK.toast('Protected email add ho gaya'); again(); }
        catch (x) { if (x.code !== 'OTP_CANCELLED') PK.toast(x.message, 'error'); }
      };
      root.querySelectorAll('[data-untrust]').forEach((b) => (b.onclick = async () => { try { await PK.api('security', { action: 'trusted_remove', id: b.dataset.untrust }); PK.toast('Trusted device hata diya'); again(); } catch (e) { PK.toast(e.message, 'error'); } }));

      // live: refresh the device list every 30 s while this page is open
      // v23.1: ONE timer only. Before, two renders at the same moment each started a timer and only one was
      // stopped → timers doubled every 30 s and the page kept reloading. Also: no refresh while you type.
      clearInterval(acTimer);
      let dirty = false;
      root.addEventListener('input', () => { dirty = true; });
      acTimer = setInterval(() => {
        if (!root.isConnected || (!embed && PK.state.view !== 'access')) { clearInterval(acTimer); acTimer = null; return; }
        const f = document.activeElement;
        if (acBusy || dirty || document.querySelector('.modal-wrap') || document.visibilityState !== 'visible' || (f && root.contains(f) && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName))) return;
        acBusy = true;
        Promise.resolve(again()).catch(() => {}).finally(() => { acBusy = false; });
      }, 30000);
      if (!embed) PK.onLeave(() => { clearInterval(acTimer); acTimer = null; });
    },
  });

  function labelForm(s, done) {
    if (!s) return;
    const m = PK.modal({ title: 'Device ka naam', body: `
      <form class="space-y-3"><p class="text-sm text-slate-500">${esc([s.os, s.browser, s.model].filter(Boolean).join(' · '))} · ${esc(s.login_id)}</p>
        <input name="label" maxlength="60" class="${PK.cls.input}" value="${esc(s.device_label || '')}" placeholder="e.g. Kunika's Dell Laptop">
        <p data-err class="text-sm text-red-700 hidden"></p>
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">Save</button></form>` });
    const f = m.el.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await PK.api('security', { action: 'label', session_id: s.id, label: f.elements.label.value }); if (s.is_me) PK.sec.setLabel(f.elements.label.value.trim()); m.close(); done(); }
      catch (x) { const er = m.el.querySelector('[data-err]'); er.textContent = x.message; er.classList.remove('hidden'); }
    };
  }
})(window.PK);
