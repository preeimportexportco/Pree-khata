/* =====================================================================
   Pree Khata — admin-push.js (v37) · Super Admin → Notifications
   Send your own message (all shops / one shop · owners + staff / owners only), switch the automatic
   ones on/off (new version, wallet low, plan ending, staff bill), see how many phones are linked
   per shop, and the history of everything sent.
   ===================================================================== */
(function (PK) {
  if (!PK) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (n) => Number(n || 0).toLocaleString('en-IN');
  const when = (t) => { try { return new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
  const KIND = { custom: ['Aapka message', 'bg-blue-50 text-blue-700'], update: ['Naya version', 'bg-violet-50 text-violet-700'], wallet: ['Wallet kam', 'bg-amber-50 text-amber-800'],
    plan: ['Plan khatam', 'bg-red-50 text-red-700'], staff_bill: ['Staff bill', 'bg-emerald-50 text-emerald-700'], test: ['Test', 'bg-slate-100 text-slate-600'] };
  const AUTO = [['update', '✨ Naya version aaya', 'Har naye build par sab phones ko (din mein max 1 baar)'], ['wallet', '💰 Wallet balance kam', '₹20 se kam hone par us shop ke owner + staff ko (din mein 1 baar)'],
    ['plan', '⏳ Plan khatam hone wala', '3 din pehle, 1 din pehle aur khatam hone par'], ['staff_bill', '🧾 Staff ne bill banaya', 'Har staff bill par shop owner ko']];
  const PAGES = [['/', 'App kholo (home)'], ['/#bot', 'Chat / Naya bill'], ['/#stock', 'Stock'], ['/#parties', 'Parties / Udhaar'], ['/#reports', 'Reports'], ['/#history', 'Bill history'], ['/#wallet', 'Wallet']];
  const F = { client: 'all', who: 'all', url: '/', title: '', body: '' };

  async function mount(box) {
    if (!box) return;
    box.innerHTML = '<div class="text-slate-400 py-8 text-center">Loading…</div>';
    let d;
    try { d = await PK.api('admin', { action: 'push_overview' }); } catch (e) { box.innerHTML = `<div class="${PK.cls.card} p-5 text-red-700">${esc(e.message)}</div>`; return; }
    if (!d.ready) { box.innerHTML = `<div class="${PK.cls.card} p-5"><div class="font-bold text-lg">🔔 Phone notifications — ek kadam baaki</div><p class="text-slate-600 mt-1">${esc(d.error || '')}</p></div>`; return; }
    const shops = (PK.state.clients || []).slice().sort((a, b) => String(a.business_name).localeCompare(String(b.business_name)));
    const nameOf = (id) => (id === '_admin' || !id ? 'Super Admin' : (shops.find((c) => String(c.id) === String(id)) || {}).business_name || `Shop ${id}`);
    const btn = PK.cls.btnSm;
    const chosenDevices = () => { if (F.client === 'all') return F.who === 'owners' ? Object.entries(d.by_shop).filter(([k]) => k !== '_admin').reduce((a, [, o]) => a + o.owners, 0) : d.devices; const o = d.by_shop[F.client]; return o ? (F.who === 'owners' ? o.owners : o.devices) : 0; };
    const sw = (k, on) => `<button type="button" data-pauto="${k}" role="switch" aria-checked="${on}" aria-label="${esc(k)}" class="w-14 h-8 rounded-full relative flex-none ${on ? 'bg-wa' : 'bg-slate-300'}"><span class="absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${on ? 'left-7' : 'left-1'}"></span></button>`;
    box.innerHTML = `<div class="space-y-4">
      <section class="rounded-2xl border-2 border-blue-200 bg-white p-3 sm:p-5 space-y-3">
        <div><div class="font-head text-xl font-extrabold">📣 Notification bhejo</div><div class="text-sm text-slate-500">Seedha phone ke notification panel mein — app band ho tab bhi. Sirf un phones par jinhone "Allow" kiya hai.</div></div>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block text-sm"><span class="font-semibold">Kisko</span><select data-pf="client" class="mt-1 h-11 w-full border border-slate-300 rounded-xl px-3 bg-white"><option value="all">Sab shops</option>${shops.map((c) => `<option value="${esc(c.id)}" ${String(F.client) === String(c.id) ? 'selected' : ''}>${esc(c.business_name)}</option>`).join('')}</select></label>
          <label class="block text-sm"><span class="font-semibold">Shop mein kaun</span><select data-pf="who" class="mt-1 h-11 w-full border border-slate-300 rounded-xl px-3 bg-white"><option value="all" ${F.who === 'all' ? 'selected' : ''}>Owner + staff</option><option value="owners" ${F.who === 'owners' ? 'selected' : ''}>Sirf owners</option></select></label>
          <label class="block text-sm sm:col-span-2"><span class="font-semibold">Title</span> <span class="text-slate-400">(80 tak)</span><input data-pf="title" maxlength="80" value="${esc(F.title)}" placeholder="e.g. Diwali offer — 1 mahina free" class="mt-1 h-11 w-full border border-slate-300 rounded-xl px-3"></label>
          <label class="block text-sm sm:col-span-2"><span class="font-semibold">Message</span> <span class="text-slate-400">(240 tak)</span><textarea data-pf="body" maxlength="240" rows="3" placeholder="e.g. Aaj se bolkar E-Way Bill bhi ban sakta hai. App kholkar try kariye." class="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2">${esc(F.body)}</textarea></label>
          <label class="block text-sm"><span class="font-semibold">Tap karne par kya khule</span><select data-pf="url" class="mt-1 h-11 w-full border border-slate-300 rounded-xl px-3 bg-white">${PAGES.map(([u, l]) => `<option value="${u}" ${F.url === u ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="flex items-end"><div class="text-sm text-slate-600" data-pcount>📱 ${nf(chosenDevices())} device par jayega</div></div>
        </div>
        <div class="flex flex-wrap gap-2"><button type="button" data-psend class="${btn} bg-wa text-white hover:bg-wa-dark">Bhejo</button><button type="button" data-push-test class="${btn} bg-slate-100 hover:bg-slate-200">Pehle mujhe test bhejo</button></div>
      </section>
      <section class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5 space-y-3">
        <div class="font-bold text-lg">⚙️ Apne aap jaane wale notifications</div>
        <div class="grid gap-3 sm:grid-cols-2">${AUTO.map(([k, t, h]) => `<div class="flex items-start gap-3 rounded-xl border border-slate-100 p-3"><div class="flex-1 min-w-0"><div class="font-semibold">${t}</div><div class="text-xs text-slate-500">${h}</div></div>${sw(k, d.auto[k])}</div>`).join('')}</div>
      </section>
      <section class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5 space-y-2">
        <div class="font-bold text-lg">📱 Kitne phones jude hain — ${nf(d.devices)} device</div>
        ${Object.keys(d.by_shop).length ? `<div class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">${Object.entries(d.by_shop).sort((a, b) => b[1].devices - a[1].devices).map(([k, o]) => `<div class="rounded-xl border border-slate-100 p-3"><div class="font-semibold truncate">${esc(nameOf(k))}</div><div class="text-xs text-slate-500">${nf(o.devices)} device · owner ${nf(o.owners)} · staff ${nf(o.staff)}</div><div class="text-[11px] text-slate-400 mt-1 truncate">${Object.entries(o.people).map(([n, c]) => `${esc(n)}${c > 1 ? ` ×${c}` : ''}`).join(', ')}</div></div>`).join('')}</div>` : '<p class="text-sm text-slate-500">Abhi kisi ne Allow nahi kiya. Har login par app ek baar poochhta hai — ya Bell 🔔 → "Chalu karo".</p>'}
        <p class="text-xs text-slate-500">Shops ko bataiye: app kholkar <b>"Haan, chalu karo"</b> dabayein (ya Bell 🔔 → Chalu karo). iPhone par pehle app ko Home Screen par add karna hota hai.</p>
      </section>
      <section class="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5 space-y-2">
        <div class="font-bold text-lg">🕘 Bheje gaye notifications</div>
        ${d.log.length ? `<div class="divide-y divide-slate-100">${d.log.map((l) => { const k = KIND[l.kind] || [l.kind, 'bg-slate-100 text-slate-600']; return `<div class="py-2.5 flex flex-wrap gap-x-3 gap-y-1 items-start"><span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${k[1]}">${esc(k[0])}</span><div class="flex-1 min-w-[200px]"><div class="font-semibold">${esc(l.title)}</div><div class="text-sm text-slate-600">${esc(l.body)}</div><div class="text-[11px] text-slate-400">${esc(l.client_id ? nameOf(l.client_id) : 'Sab shops')} · ${when(l.created_at)}${l.by_name ? ` · ${esc(l.by_name)}` : ''}</div></div><div class="text-sm whitespace-nowrap"><b class="text-emerald-700">${nf(l.sent)}</b> pahuncha${l.failed ? ` · <b class="text-red-600">${nf(l.failed)}</b> fail` : ''}</div></div>`; }).join('')}</div>` : '<p class="text-sm text-slate-500">Abhi kuch nahi bheja.</p>'}
      </section></div>`;

    const count = () => { const el = box.querySelector('[data-pcount]'); if (el) el.textContent = `📱 ${nf(chosenDevices())} device par jayega`; };
    box.querySelectorAll('[data-pf]').forEach((el) => { el.oninput = el.onchange = () => { F[el.dataset.pf] = el.value; if (el.dataset.pf === 'client' || el.dataset.pf === 'who') count(); }; });
    box.querySelectorAll('[data-pauto]').forEach((b) => { b.onclick = async () => {
      const on = b.getAttribute('aria-checked') !== 'true';
      b.disabled = true;
      try { await PK.api('admin', { action: 'push_settings', [b.dataset.pauto]: on }); d.auto[b.dataset.pauto] = on; b.setAttribute('aria-checked', String(on)); b.className = b.className.replace(on ? 'bg-slate-300' : 'bg-wa', on ? 'bg-wa' : 'bg-slate-300'); b.firstElementChild.className = b.firstElementChild.className.replace(on ? 'left-1' : 'left-7', on ? 'left-7' : 'left-1'); }
      catch (e) { PK.toast(e.message, 'error'); } finally { b.disabled = false; }
    }; });
    box.querySelector('[data-psend]').onclick = async (e) => {
      const b = e.currentTarget;
      if (!F.title.trim()) return PK.toast('Title likhiye', 'error');
      const n = chosenDevices();
      if (!n) return PK.toast('Is choice mein koi phone juda nahi — pehle shops se "Allow" karwaiye', 'error');
      if (!window.confirm(`${n} device par yeh notification bhejein?\n\n${F.title}\n${F.body}`)) return;
      b.disabled = true;
      try {
        const r = await PK.api('admin', { action: 'push_send', client_id: F.client, who: F.who, url: F.url, title: F.title, body: F.body });
        PK.toast(`✓ ${r.sent} device par pahuncha${r.failed ? ` · ${r.failed} fail` : ''}${r.removed ? ` · ${r.removed} purane phone hataye` : ''}`);
        F.title = ''; F.body = '';
        mount(box);
      } catch (x) { PK.toast(x.message, 'error'); b.disabled = false; }
    };
  }
  PK.adminPush = { mount };
})(window.PK);
