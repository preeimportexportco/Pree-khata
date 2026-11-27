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
    async render(root) {
      const clients = PK.state.clients;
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

      const kpi = (l, v, s, tone = '') => `<div class="${PK.cls.card} p-4"><div class="text-sm font-semibold text-stone-500">${l}</div><div class="font-head font-extrabold leading-none mt-2 whitespace-nowrap ${tone}" style="font-size:clamp(24px,3.4vw,34px)">${v}</div><div class="text-xs text-stone-500 mt-1">${s}</div></div>`;
      root.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div><h1 class="font-head text-3xl sm:text-4xl font-extrabold leading-none">Pree Admin</h1><p class="text-sm text-stone-500 mt-1">Super Admin Portal · sab clients ek jagah</p></div>
            <button id="ad-add" class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark">+ Add Client</button>
          </div>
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
              <select id="ad-plan" class="h-10 border border-stone-300 rounded-lg px-2 bg-white"><option value="all">All plans</option>${PK.C.PLANS.map((p) => `<option>${esc(p)}</option>`).join('')}</select>
            </div>
            <div class="overflow-x-auto">
            ${list.length ? `<table class="w-full text-sm"><thead><tr class="border-b border-stone-200">
              <th class="${PK.cls.th}">Business</th><th class="${PK.cls.th}">Plan Status</th><th class="${PK.cls.th}">GST</th><th class="${PK.cls.th} text-right">Bills (30d)</th><th class="${PK.cls.th} text-right">Today</th><th class="${PK.cls.th} text-right">AI est.</th><th></th></tr></thead>
              <tbody>${list.map((c) => { const s = stats[c.id] || { b30: 0, bToday: 0, sToday: 0, msgs: new Set() }; return `
                <tr class="border-b border-stone-100">
                  <td class="${PK.cls.td}"><div class="flex items-center gap-3">${PK.logoHTML(c, 40)}<div><div class="font-semibold">${esc(c.business_name)}</div><div class="text-xs text-stone-500">${esc(c.owner_name || '—')}</div></div></div></td>
                  <td class="${PK.cls.td}"><select data-plan="${esc(c.id)}" class="h-9 border border-stone-300 rounded-lg px-2 bg-white text-sm">${PK.C.PLANS.concat(PK.C.PLANS.includes(c.plan_status) || !c.plan_status ? [] : [c.plan_status]).map((p) => `<option ${p === c.plan_status ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select><div class="mt-1">${PK.planBadge(c.plan_status)}</div></td>
                  <td class="${PK.cls.td}"><button data-gst="${esc(c.id)}" role="switch" aria-checked="${!!c.gst_enabled}" class="w-14 h-8 rounded-full relative ${c.gst_enabled ? 'bg-wa' : 'bg-stone-300'}" aria-label="GST for ${esc(c.business_name)}"><span class="absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${c.gst_enabled ? 'left-7' : 'left-1'}"></span></button><div class="text-xs text-stone-500 mt-1">${c.gst_enabled ? 'ON' : 'OFF'}</div></td>
                  <td class="${PK.cls.td} text-right font-semibold">${nf(s.b30)}</td>
                  <td class="${PK.cls.td} text-right whitespace-nowrap">${nf(s.bToday)} · ${rs(s.sToday)}</td>
                  <td class="${PK.cls.td} text-right whitespace-nowrap">${rs(s.msgs.size * AI_COST_PER_MESSAGE)}</td>
                  <td class="${PK.cls.td} text-right"><div class="flex justify-end gap-2 flex-wrap">
                    <button data-logo="${esc(c.id)}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Logo</button>
                    <button data-edit="${esc(c.id)}" class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Edit</button>
                    <button data-viewas="${esc(c.id)}" class="${PK.cls.btnSm} bg-orange-500 text-white hover:bg-orange-600 whitespace-nowrap">View as Client</button>
                  </div></td>
                </tr>`; }).join('')}</tbody></table>`
            : `<p class="text-stone-500 py-10 text-center">${clients.length ? 'Is filter mein koi client nahi.' : 'Abhi koi client nahi — "+ Add Client" dabaiye.'}</p>`}
            </div>
          </section>
        </div>`;

      const $ = (s) => root.querySelector(s);
      $('#ad-plan').value = A.plan;
      $('#ad-plan').onchange = (e) => { A.plan = e.target.value; PK.show('admin'); };
      $('#ad-q').oninput = PK.u.debounce((e) => { A.q = e.target.value; PK.show('admin'); }, 400);
      $('#ad-add').onclick = () => clientForm(null);
      root.querySelectorAll('[data-plan]').forEach((s) => (s.onchange = () => setPlan(s.dataset.plan, s.value)));
      root.querySelectorAll('[data-gst]').forEach((b) => (b.onclick = () => PK.toggleGst(b.dataset.gst)));
      root.querySelectorAll('[data-logo]').forEach((b) => (b.onclick = () => logoManager(find(b.dataset.logo))));
      root.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => clientForm(find(b.dataset.edit))));
      root.querySelectorAll('[data-viewas]').forEach((b) => (b.onclick = async () => {
        await PK.setClient(b.dataset.viewas, { support: true, rerender: false });
        window.scrollTo(0, 0);
        PK.show('bot');
      }));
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
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Business name</span><input name="business_name" required class="${PK.cls.input}" value="${esc(c ? c.business_name : '')}" placeholder="e.g. Sharma Hardware"></label>
        <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Owner name</span><input name="owner_name" class="${PK.cls.input}" value="${esc(c ? c.owner_name || '' : '')}" placeholder="e.g. Rajesh Sharma"></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">Plan status</span><select name="plan_status" class="${PK.cls.input}">${PK.C.PLANS.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
          <label class="flex items-center gap-2 mt-6"><input type="checkbox" name="gst_enabled" class="w-5 h-5 accent-emerald-700"> <span class="font-semibold">GST ON</span></label>
        </div>
        ${edit ? '' : `<label class="block"><span class="block text-sm font-semibold text-stone-600 mb-1">First warehouse (optional)</span><input name="wh" class="${PK.cls.input}" placeholder="e.g. Main Godown"></label>`}
        <button class="${PK.cls.btn} w-full bg-wa text-white hover:bg-wa-dark">${edit ? 'Save changes' : 'Create client'}</button>
      </form>` });
    const f = m.el.querySelector('form');
    f.elements.plan_status.value = c ? (c.plan_status || 'Active') : 'Trial';
    f.elements.gst_enabled.checked = c ? !!c.gst_enabled : true;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const row = { business_name: f.elements.business_name.value.trim(), owner_name: f.elements.owner_name.value.trim() || null, plan_status: f.elements.plan_status.value, gst_enabled: f.elements.gst_enabled.checked };
      if (!row.business_name) return;
      const btn = f.querySelector('button'); btn.disabled = true;
      try {
        if (edit) await updateClient(c.id, row, 'Client update ho gaya');
        else {
          const [created] = await PK.db.run(PK.sb.from('clients').insert(row).select());
          const wh = f.elements.wh.value.trim();
          if (wh) { await PK.db.run(PK.sb.from('warehouses').insert({ client_id: created.id, name: wh })); PK.emit('warehouses:changed'); }
          await PK.loadClients();
          PK.renderChrome();
          PK.toast(`${row.business_name} add ho gaya`);
        }
        m.close(); PK.show('admin');
      } catch (err) { btn.disabled = false; }
    };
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

  function logoManager(c) {
    let pending = c.logo_url || null;
    const m = PK.modal({ title: `Logo – ${c.business_name}`, body: `
      <div class="flex items-center gap-4 mb-4">
        <div data-prev class="w-28 h-28 rounded-2xl border border-dashed border-stone-300 grid place-items-center bg-stone-50 overflow-hidden"></div>
        <div class="text-sm text-stone-600">Bill, WhatsApp header aur E-Way slip par yahi logo dikhega. Square logo best rahega.</div>
      </div>
      <label class="block mb-3"><span class="block text-sm font-semibold text-stone-600 mb-1">Upload from computer / phone</span>
        <input type="file" accept="image/*" data-file class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-4 file:py-2.5 file:font-semibold file:text-emerald-800"></label>
      <div class="text-center text-xs text-stone-400 my-2">— ya —</div>
      <label class="block mb-3"><span class="block text-sm font-semibold text-stone-600 mb-1">Image URL (https://…)</span>
        <div class="flex gap-2"><input data-url class="${PK.cls.input}" placeholder="https://example.com/logo.png" value="${esc(c.logo_url && c.logo_url.startsWith('https://') ? c.logo_url : '')}"><button type="button" data-useurl class="${PK.cls.btnSm} bg-stone-100 hover:bg-stone-200">Preview</button></div></label>
      <p data-err class="text-sm text-red-700 hidden mb-2"></p>
      <div class="flex flex-wrap gap-2">
        <button data-save class="${PK.cls.btn} bg-wa text-white hover:bg-wa-dark flex-1">${c.logo_url ? 'Update Logo' : 'Save Logo'}</button>
        ${c.logo_url ? `<button data-remove class="${PK.cls.btn} bg-red-50 text-red-700 hover:bg-red-100">Remove Logo</button>` : ''}
      </div>` });
    const el = m.el, err = el.querySelector('[data-err]'), prev = el.querySelector('[data-prev]');
    const showErr = (t) => { err.textContent = t; err.classList.toggle('hidden', !t); };
    const draw = () => {
      prev.innerHTML = pending ? `<img src="${esc(pending)}" alt="Logo preview" class="max-w-full max-h-full object-contain">` : '<span class="text-xs text-stone-400">No logo</span>';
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
      if (!pending) return showErr('Pehle image upload kariye ya URL daaliye');
      e.target.disabled = true;
      try { await updateClient(c.id, { logo_url: pending }, 'Logo save ho gaya'); m.close(); PK.show('admin'); }
      catch (x) { e.target.disabled = false; }
    };
    const rm = el.querySelector('[data-remove]');
    if (rm) rm.onclick = async () => {
      rm.disabled = true;
      try { await updateClient(c.id, { logo_url: null }, 'Logo hata diya'); m.close(); PK.show('admin'); }
      catch (x) { rm.disabled = false; }
    };
  }
})(window.PK);
