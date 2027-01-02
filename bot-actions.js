/* =====================================================================
   Pree Khata — bot-actions.js
   Chat actions for the WhatsApp simulator. Gemini (api/ai-chat.js) or the
   offline router below decides WHAT the user wants; this file shows a card
   for it inside the chat, saves it with the user's own login (Row Level
   Security + database functions), and refreshes the data right away.

   Every read and write here uses env.c.id — the shop being viewed
   (the shop owner's own shop, or the shop the Super Admin opened with
   "Login as Client").

   Actions: check_stock · add_item · update_item_rate · add_warehouse ·
            list_warehouses · add_party (+ opening balance) · list_parties · check_udhaar ·
            add_udhaar · add_staff · eway_bill · bill_card ·
            show_invoice / delete_invoice / edit_invoice (v7: by bill number, typed or spoken)
   Every bill card in the chat has 3 buttons: 🗑 Delete kare · ✏️ Modify kare · 🖨 Print kare
   (same rules as Live Bills: E-Way Bill lock, edit / delete permission, confirmation, number reuse / retire)
   (create_sale and record_payment use the bill/payment cards in whatsapp-bot.js)
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, rs, nf, r2, num } = PK.u;
  const P = () => PK.parser;
  const A = {};
  const D = {};

  /* ---------------- small helpers ---------------- */
  const title = (s) => String(s || '').trim().replace(/\s+/g, ' ').replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase());
  const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, '');
  const LOW = () => PK.C.LOW_STOCK;
  const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
  const loginUrl = () => `${location.origin}${location.pathname}`;
  const dmy = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v || '') : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
  const missingFn = (msg) => /pk_add_udhaar|purchase_rate|function .* does not exist|could not find the function|schema cache/i.test(String(msg || ''));
  const UPGRADE = 'Database update baaki hai — Supabase → SQL Editor mein supabase/v5-upgrade.sql ek baar chalaiye.';

  function unitCanon(u) {
    if (!u) return null;
    const k = P().unitOf(String(u).toLowerCase()) || title(u);
    return PK.C.UNITS.find((x) => x.toLowerCase() === String(k).toLowerCase()) || title(k);
  }
  function genPassword() {
    const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', dig = '23456789';
    const r = crypto.getRandomValues(new Uint8Array(10));
    let p = ''; for (let i = 0; i < 7; i++) p += abc[r[i] % abc.length];
    for (let i = 7; i < 10; i++) p += dig[r[i] % dig.length];
    return p;
  }
  function suggestLogin(shop, name) {
    const ini = String(shop || '').replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toLowerCase() || 'pk';
    const first = String(P().toRoman(name || '')).toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean)[0] || 'staff';
    const id = `${ini}.${first}`.slice(0, 32);
    return LOGIN_RE.test(id) ? id : `staff.${Date.now().toString(36)}`;
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; }
    catch (e) {
      try { const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; }
      catch (x) { return false; }
    }
  }

  /** Fuzzy item match, treating the same item in several godowns as one choice. */
  function bestByName(phrase, list) {
    const m = P().matchItem(phrase || '', list);
    const groups = [];
    for (const c of m.candidates) {
      const k = normName(c.item.name);
      if (!groups.find((g) => g.k === k)) groups.push({ k, name: c.item.name, score: c.score });
    }
    const exact = groups.find((g) => g.k === normName(phrase));
    const top = exact || groups[0];
    const auto = !!top && (!!exact || !!m.item || (top.score >= P().AUTO && (!groups[1] || top.score - groups[1].score >= 0.08)));
    return { pick: auto ? top : null, groups };
  }
  const itemsByKey = (S, k) => S.items.filter((i) => normName(i.name) === k);
  function whMatch(name, S) {
    if (!name) return null;
    const m = P().matchItem(name, S.warehouses);
    return m.item || (m.candidates[0] && m.candidates[0].score >= 0.6 ? m.candidates[0].item : null);
  }
  function partyPick(name, S) {
    if (!name) return { match: null, candidates: [] };
    const exact = S.parties.find((p) => normName(p.name) === normName(name));
    if (exact) return { match: exact, candidates: [] };
    return P().matchParty(name, S.parties);
  }
  function invoicesOf(rows) {
    const m = new Map();
    for (const b of rows) {
      if (!b.invoice_no) continue;
      const g = m.get(b.invoice_no) || { invoice_no: b.invoice_no, party_name: b.party_name, sale_date: b.sale_date, rows: [], total: 0, gst: 0, eway_bill_no: null, eway_status: null, payment_status: b.payment_status, paid: num(b.paid_amount) };
      g.rows.push(b); g.total = r2(g.total + num(b.total_amount)); g.gst = r2(g.gst + num(b.gst_amount));
      if (b.eway_bill_no) { g.eway_bill_no = b.eway_bill_no; g.eway_status = b.eway_status; }
      m.set(b.invoice_no, g);
    }
    return [...m.values()];
  }
  const ewbActive = (g) => !!g.eway_bill_no && g.eway_status !== 'CANCELLED';

  /* ---------------- card building blocks ---------------- */
  const TONE = {
    blue: 'border-blue-200 bg-blue-50 text-wa-dark hover:bg-blue-100', green: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
    gray: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50', orange: 'border-orange-200 bg-orange-50 text-orange-800 hover:bg-orange-100',
    red: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100', ink: 'border-slate-700 bg-ink text-white hover:bg-slate-700',
  };
  const btn = (attrs, label, tone = 'blue') => `<button type="button" ${attrs} class="text-xs font-semibold rounded-full px-3 py-1.5 border ${TONE[tone]}">${label}</button>`;
  const link = (href, label, tone = 'green') => `<a href="${esc(href)}" target="_blank" rel="noopener" class="inline-block text-xs font-semibold rounded-full px-3 py-1.5 border ${TONE[tone]}">${label}</a>`;
  const newBtn = (idx, act, args, label, tone) => btn(`data-ba="new" data-i="${idx}" data-act="${act}" data-args="${esc(JSON.stringify(args || {}))}"`, label, tone);
  const field = (idx, f, label, value, o = {}) => `<label class="block ${o.wrap || ''}"><span class="block text-[11px] font-semibold text-slate-500 mb-0.5">${label}</span><input data-ba-f="${f}" data-i="${idx}" ${o.type ? `type="${o.type}"` : ''} ${o.type === 'number' ? 'min="0" step="any" inputmode="decimal"' : ''} ${o.max ? `maxlength="${o.max}"` : ''} autocomplete="off" class="w-full h-9 px-2 rounded-lg border border-slate-300 text-sm bg-white ${o.cls || ''}" value="${esc(value ?? '')}" placeholder="${esc(o.ph || '')}" aria-label="${esc(label)}"></label>`;
  const select = (idx, f, label, opts, value, o = {}) => `<label class="block ${o.wrap || ''}"><span class="block text-[11px] font-semibold text-slate-500 mb-0.5">${label}</span><select data-ba-f="${f}" data-i="${idx}" class="w-full h-9 px-2 rounded-lg border border-slate-300 text-sm bg-white" aria-label="${esc(label)}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const head = (icon, t, d) => `<div class="flex items-center gap-1.5 font-semibold"><span aria-hidden="true">${icon}</span><span>${t}</span>${d && d.ai ? '<span class="ml-auto text-[10px] font-bold text-violet-600">AI se samjha</span>' : ''}</div>`;
  const saveRow = (idx, label) => `<div class="flex gap-2 pt-1"><button type="button" data-ba="save" data-i="${idx}" class="${PK.cls.btn} min-h-[40px] bg-wa text-white hover:bg-wa-dark">${label}</button><button type="button" data-ba="cancel" data-i="${idx}" class="${PK.cls.btn} min-h-[40px] bg-white border border-slate-300">Cancel</button></div><div class="text-[11px] text-slate-500">"1 / haan" bolkar bhi save kar sakte hain</div>`;
  const errLine = (d) => (d.err ? `<p class="text-sm text-red-700 bg-red-50 rounded-lg px-2 py-1" role="alert">${esc(d.err)}</p>` : '');
  const row = (left, right, cls = '') => `<div class="flex justify-between gap-3 py-1 text-sm ${cls}"><span class="min-w-0">${left}</span><span class="text-right whitespace-nowrap">${right}</span></div>`;
  const list = (rows) => `<div class="divide-y divide-slate-100">${rows.join('')}</div>`;
  const unitOpts = (u) => [...new Set([u, ...PK.C.UNITS].filter(Boolean))].map((x) => [x, x]);

  /* =====================================================================
     1. STOCK CHECK — one item, low stock, or whole inventory
     ===================================================================== */
  D.check_stock = {
    start(d, env) {
      const S = env.S, a = d.args;
      let items = S.items;
      const wh = whMatch(a.warehouse_name, S);
      if (wh) items = items.filter((i) => String(i.warehouse_id) === String(wh.id));
      if (a.item_name) {
        const r = bestByName(a.item_name, items);
        const top = r.pick || (r.groups[0] && r.groups[0].score >= 0.6 ? r.groups[0] : null);
        if (top) { items = itemsByKey({ items }, top.k); d.title = `${top.name} — stock`; }
        else if (r.groups.length) { const ks = r.groups.map((g) => g.k); items = items.filter((i) => ks.includes(normName(i.name))); d.title = `“${a.item_name}” — milte-julte items`; }
        else { items = []; d.title = `“${a.item_name}” stock mein nahi mila`; d.offerAdd = a.item_name; }
      } else if (a.low_only) { items = items.filter((i) => num(i.stock) < LOW()); d.title = `Kam stock (${LOW()} se kam)`; }
      else d.title = wh ? `${wh.name} — poora stock` : 'Poora stock / Inventory';
      if (wh && a.item_name) d.title += ` · ${wh.name}`;
      d.ids = items.map((i) => String(i.id));
      d.status = 'info';
    },
    html(d, idx, env) {
      const items = d.ids.map((id) => env.S.items.find((i) => String(i.id) === id)).filter(Boolean);   // live values
      const shown = items.slice(0, 40);
      const value = items.reduce((s, i) => s + num(i.stock) * (num(i.purchase_rate) > 0 ? num(i.purchase_rate) : num(i.rate)), 0);
      const low = items.filter((i) => num(i.stock) < LOW()).length;
      return `${head('📦', esc(d.title), d)}
        ${items.length ? list(shown.map((i) => row(`<b>${esc(i.name)}</b><span class="block text-[11px] text-slate-500">${esc(PK.whName(i.warehouse_id))} · ${rs(i.rate)}/${esc(i.unit || 'unit')}${i.purchase_rate ? ` · kharid ${rs(i.purchase_rate)}` : ''}</span>`,
            `<b class="${num(i.stock) < LOW() ? 'text-red-600' : 'text-emerald-700'}">${nf(i.stock)} ${esc(i.unit || '')}</b>${num(i.stock) < LOW() ? '<span class="block text-[10px] text-red-600">kam hai</span>' : ''}`)))
          + (items.length > shown.length ? `<p class="text-xs text-slate-500">+${nf(items.length - shown.length)} aur — Stock page par dekhiye</p>` : '')
          + `<div class="text-xs text-slate-600 border-t border-slate-200 pt-1">${nf(items.length)} item · stock value ${rs(value)}${low ? ` · <span class="text-red-600 font-semibold">${nf(low)} kam</span>` : ''}</div>`
          : `<p class="text-sm text-slate-600">${d.args.low_only ? 'Sab items ka stock theek hai 👍' : env.S.items.length ? 'Koi item nahi mila.' : 'Abhi stock mein koi item nahi.'}</p>`}
        <div class="flex flex-wrap gap-1.5 pt-1">
          ${d.offerAdd || !env.S.items.length ? newBtn(idx, 'add_item', { item_name: d.offerAdd || '' }, '+ Naya item add karo', 'green') : ''}
          ${items.length && new Set(items.map((i) => normName(i.name))).size === 1 ? newBtn(idx, 'update_item_rate', { item_name: items[0].name }, 'Rate badlo') : ''}
          ${!d.args.low_only && !d.args.item_name ? newBtn(idx, 'check_stock', { low_only: true }, 'Sirf kam stock', 'gray') : ''}
          ${btn(`data-ba="go" data-view="stock" data-i="${idx}"`, 'Stock page', 'gray')}</div>`;
    },
  };

  /* =====================================================================
     2. ADD ITEM
     ===================================================================== */
  D.add_item = {
    start(d, env) {
      const S = env.S, a = d.args;
      const wh = whMatch(a.warehouse_name, S) || S.warehouses.find((w) => String(w.id) === String(env.ui.warehouse)) || S.warehouses[0];
      d.v = { name: title(a.item_name), unit: unitCanon(a.unit) || 'Piece', rate: a.rate ?? '', purchase: a.purchase_rate ?? '', stock: a.opening_stock ?? '',
        gst: a.gst_percent ?? (env.c.gst_enabled ? 18 : 0), wh: wh ? String(wh.id) : '', hsn: a.hsn_code || '' };
      if (a.warehouse_name && !whMatch(a.warehouse_name, S)) d.note = `Godown “${a.warehouse_name}” nahi mila — neeche chuniye ya pehle banaiye.`;
      d.status = S.warehouses.length ? 'pending' : 'info';
    },
    html(d, idx, env) {
      const S = env.S, v = d.v;
      if (d.status === 'info') return `${head('📦', 'Naya item', d)}<p class="text-sm">Item rakhne ke liye pehle ek godown banaiye.</p><div class="pt-1">${newBtn(idx, 'add_warehouse', { name: 'Main Godown' }, '+ Godown banao', 'green')}</div>`;
      const dup = S.items.filter((i) => v.name && normName(i.name) === normName(v.name));
      return `${head('➕', 'Naya item add', d)}
        <div class="grid grid-cols-2 gap-1.5">
          ${field(idx, 'name', 'Item ka naam', v.name, { wrap: 'col-span-2', max: 100 })}
          ${select(idx, 'unit', 'Unit', unitOpts(v.unit), v.unit)}
          ${field(idx, 'stock', 'Opening stock', v.stock, { type: 'number' })}
          ${field(idx, 'rate', 'Bechne ka rate ₹ (optional)', v.rate, { type: 'number' })}
          ${field(idx, 'purchase', 'Kharid rate ₹ (optional)', v.purchase, { type: 'number' })}
          ${(PK.client() || {}).gst_enabled ? select(idx, 'gst', 'GST', PK.C.GSTS.map((g) => [g, `${g}%`]), v.gst) : ''}
          ${field(idx, 'hsn', 'HSN (optional)', v.hsn, { max: 8 })}
          ${select(idx, 'wh', 'Godown', S.warehouses.map((w) => [w.id, w.name]), v.wh, { wrap: 'col-span-2' })}
        </div>
        ${d.note ? `<p class="text-xs text-amber-700">${esc(d.note)}</p>` : ''}
        ${dup.length ? `<p class="text-xs text-amber-700">“${esc(dup[0].name)}” pehle se hai: ${dup.map((i) => `${esc(PK.whName(i.warehouse_id))} (${nf(i.stock)})`).join(', ')}</p>` : ''}
        ${errLine(d)}${saveRow(idx, 'Save item')}`;
    },
    async save(d, env) {
      const v = d.v, c = env.c, name = String(v.name || '').trim().replace(/\s+/g, ' ');
      if (!name) throw new Error('Item ka naam likhiye');
      if (num(v.rate) < 0) throw new Error('Rate 0 ya zyada');   // v40: selling rate optional — billing asks for it
      if (!v.wh) throw new Error('Godown chuniye');
      if (num(v.stock) < 0) throw new Error('Stock 0 ya zyada');
      if (env.S.items.some((i) => normName(i.name) === normName(name) && String(i.warehouse_id) === String(v.wh))) throw new Error(`${name} is godown mein pehle se hai — rate badalna ho to "${name} ka rate … kar do" boliye`);
      const rowData = { client_id: c.id, warehouse_id: v.wh, name, unit: v.unit || 'Piece', rate: num(v.rate), gst_percent: num(v.gst), stock: num(v.stock) };
      if (String(v.hsn || '').trim()) rowData.hsn_code = String(v.hsn).trim();
      if (num(v.purchase) > 0) rowData.purchase_rate = num(v.purchase);
      let note = '';
      let res = await PK.sb.from('items').insert(rowData).select();
      if (res.error && rowData.purchase_rate !== undefined && missingFn(res.error.message)) { delete rowData.purchase_rate; note = ` · kharid rate save nahi hua (${UPGRADE})`; res = await PK.sb.from('items').insert(rowData).select(); }
      if (res.error) throw new Error(res.error.message);
      await env.refresh();
      d.after = [{ label: 'Stock dekho', act: 'check_stock', args: { item_name: name } }, { label: '+ Aur item', act: 'add_item', args: {} }];
      return `✅ Naya item add: <b>${esc(name)}</b><br><span class="text-sm">${nf(rowData.stock)} ${esc(rowData.unit)} · ${rowData.rate > 0 ? `${rs(rowData.rate)}/${esc(rowData.unit)}` : 'rate bill par'}${rowData.purchase_rate ? ` · kharid ${rs(rowData.purchase_rate)}` : ''}${c.gst_enabled ? ` · GST ${rowData.gst_percent}%` : ''} · ${esc(PK.whName(rowData.warehouse_id))}</span>${note ? `<br><span class="text-xs text-amber-700">${esc(note)}</span>` : ''}`;
    },
  };

  /* =====================================================================
     3. CHANGE ITEM RATE (fuzzy item match; same item in all godowns)
     ===================================================================== */
  D.update_item_rate = {
    start(d, env) {
      const a = d.args, r = bestByName(a.item_name || '', env.S.items);
      d.groups = r.groups.slice(0, 4).map((g) => ({ k: g.k, name: g.name }));
      d.v = { key: r.pick ? r.pick.k : '', sale: a.sale_rate ?? '', purchase: a.purchase_rate ?? '' };
      d.spoken = a.item_name || '';
    },
    html(d, idx, env) {
      const v = d.v;
      if (!v.key) {
        return `${head('🏷️', 'Rate badlo', d)}
          <p class="text-sm">${d.spoken ? `“${esc(d.spoken)}” — ${d.groups.length ? 'kaunsa item?' : 'stock mein nahi mila.'}` : 'Kis item ka rate badalna hai?'}</p>
          <div class="flex flex-wrap gap-1.5">${d.groups.map((g) => btn(`data-ba="pick" data-k="${esc(g.k)}" data-i="${idx}"`, esc(g.name))).join('')}
            ${d.spoken ? newBtn(idx, 'add_item', { item_name: d.spoken, rate: num(v.sale) || undefined }, '+ Naya item banao', 'green') : ''}</div>
          ${btn(`data-ba="cancel" data-i="${idx}"`, 'Cancel', 'gray')}`;
      }
      const items = itemsByKey(env.S, v.key);
      if (!items.length) { v.key = ''; return this.html(d, idx, env); }
      const it = items[0];
      const rates = [...new Set(items.map((i) => num(i.rate)))];
      return `${head('🏷️', `Rate badlo — ${esc(it.name)}`, d)}
        <div class="text-sm text-slate-600">Abhi: <b>${rates.map((x) => rs(x)).join(' / ')}</b> per ${esc(it.unit || 'unit')}${items.some((i) => i.purchase_rate) ? ` · kharid ${[...new Set(items.map((i) => rs(i.purchase_rate || 0)))].join(' / ')}` : ''}
          ${btn(`data-ba="unpick" data-i="${idx}"`, 'item badlo', 'gray')}</div>
        <div class="grid grid-cols-2 gap-1.5">
          ${field(idx, 'sale', 'Naya bechne ka rate ₹', v.sale, { type: 'number' })}
          ${field(idx, 'purchase', 'Naya kharid rate ₹ (optional)', v.purchase, { type: 'number' })}
        </div>
        ${items.length > 1 ? `<p class="text-xs text-slate-500">Yeh item ${nf(items.length)} godown mein hai — sab mein naya rate lagega.</p>` : ''}
        ${errLine(d)}${saveRow(idx, 'Save rate')}`;
    },
    async save(d, env) {
      const v = d.v, items = itemsByKey(env.S, v.key);
      if (!items.length) throw new Error('Item chuniye');
      const patch = {};
      if (num(v.sale) > 0) patch.rate = num(v.sale);
      if (num(v.purchase) > 0) patch.purchase_rate = num(v.purchase);
      if (!Object.keys(patch).length) throw new Error('Naya rate likhiye');
      const old = [...new Set(items.map((i) => num(i.rate)))];
      const { error } = await PK.sb.from('items').update(patch).in('id', items.map((i) => i.id)).eq('client_id', env.c.id);
      if (error) throw new Error(missingFn(error.message) ? UPGRADE : error.message);
      await env.refresh();
      d.after = [{ label: 'Stock dekho', act: 'check_stock', args: { item_name: items[0].name } }];
      return `✅ <b>${esc(items[0].name)}</b>${patch.rate ? ` ka rate ${old.map((x) => rs(x)).join(' / ')} → <b>${rs(patch.rate)}</b>` : ''}${patch.purchase_rate ? `${patch.rate ? ' ·' : ''} kharid rate <b>${rs(patch.purchase_rate)}</b>` : ''} per ${esc(items[0].unit || 'unit')}${items.length > 1 ? ` · ${nf(items.length)} godown` : ''}`;
    },
  };

  /* =====================================================================
     4. GODOWNS — add + list
     ===================================================================== */
  D.add_warehouse = {
    start(d) { d.v = { name: title(d.args.name), address: d.args.address || '' }; },
    html(d, idx, env) {
      const S = env.S, v = d.v;
      return `${head('🏬', 'Naya godown / warehouse', d)}
        ${field(idx, 'name', 'Godown ka naam', v.name, { max: 60, ph: 'e.g. Main Godown' })}
        ${field(idx, 'address', 'Location (optional)', v.address, { max: 120, ph: 'e.g. Loni, Ghaziabad' })}
        ${S.warehouses.length ? `<p class="text-xs text-slate-500">Abhi ${nf(S.warehouses.length)} godown: ${S.warehouses.map((w) => esc(w.name)).join(', ')}</p>` : ''}
        ${errLine(d)}${saveRow(idx, 'Save godown')}`;
    },
    async save(d, env) {
      const name = String(d.v.name || '').trim().replace(/\s+/g, ' ');
      if (!name) throw new Error('Godown ka naam likhiye');
      if (env.S.warehouses.some((w) => normName(w.name) === normName(name))) throw new Error(`“${name}” naam ka godown pehle se hai`);
      const { error } = await PK.sb.from('warehouses').insert({ client_id: env.c.id, name, location: String(d.v.address || '').trim() || null });
      if (error) throw new Error(error.message);
      await env.refresh();
      d.after = [{ label: 'Sab godown', act: 'list_warehouses', args: {} }, { label: '+ Item add karo', act: 'add_item', args: { warehouse_name: name } }];
      return `✅ Naya godown bana: <b>${esc(name)}</b>${d.v.address ? ` · ${esc(d.v.address)}` : ''}<br><span class="text-sm text-slate-600">Ab kul ${nf(env.S.warehouses.length)} godown.</span>`;
    },
  };
  D.list_warehouses = {
    start(d) { d.status = 'info'; },
    html(d, idx, env) {
      const S = env.S;
      const rows = S.warehouses.map((w) => {
        const its = S.items.filter((i) => String(i.warehouse_id) === String(w.id));
        return row(`<b>${esc(w.name)}</b><span class="block text-[11px] text-slate-500">${esc(w.location || '—')}</span>`, `${nf(its.length)} item<span class="block text-[11px] text-slate-500">${rs(its.reduce((s, i) => s + num(i.stock) * (num(i.purchase_rate) > 0 ? num(i.purchase_rate) : num(i.rate)), 0))}</span>`);
      });
      return `${head('🏬', `Godown / Warehouses (${nf(S.warehouses.length)})`, d)}
        ${rows.length ? list(rows) : '<p class="text-sm text-slate-600">Abhi koi godown nahi.</p>'}
        <div class="flex flex-wrap gap-1.5 pt-1">${newBtn(idx, 'add_warehouse', {}, '+ Naya godown', 'green')}${btn(`data-ba="go" data-view="stock" data-i="${idx}"`, 'Stock page', 'gray')}</div>`;
    },
  };

  /* =====================================================================
     5. PARTIES — add + list/search
     ===================================================================== */
  D.add_party = {
    start(d) {
      const a = d.args;
      const pin = (String(a.address || '').match(/\b\d{6}\b/) || [])[0] || '';
      d.v = { name: title(a.name), phone: a.phone || '', gstin: a.gstin || '', address: a.address || '', pincode: pin, opening: a.opening_balance ?? '' };
    },
    html(d, idx, env) {
      const v = d.v, near = v.name ? P().matchParty(v.name, env.S.parties).candidates.filter((c) => c.score >= 0.85).slice(0, 2) : [];
      return `${head('👤', 'Nayi party / customer', d)}
        <div class="grid grid-cols-2 gap-1.5">
          ${field(idx, 'name', 'Party ka naam', v.name, { wrap: 'col-span-2', max: 60 })}
          ${field(idx, 'phone', 'Mobile', v.phone, { max: 13, ph: '10 digit' })}
          ${field(idx, 'gstin', 'GSTIN (optional)', v.gstin, { max: 15, cls: 'uppercase font-mono' })}
          ${field(idx, 'address', 'Address / City (optional)', v.address, { wrap: 'col-span-2', max: 160 })}
          ${field(idx, 'pincode', 'Pincode (E-Way ke liye)', v.pincode, { max: 6 })}
          ${field(idx, 'opening', 'Opening balance ₹ (purana udhaar)', v.opening, { type: 'number', wrap: 'col-span-2', ph: '0' })}
        </div>
        ${near.length ? `<p class="text-xs text-amber-700">Milti-julti party pehle se: ${near.map((c) => `<b>${esc(c.party.name)}</b>`).join(', ')}</p>` : ''}
        ${errLine(d)}${saveRow(idx, 'Save party')}`;
    },
    async save(d, env) {
      const v = d.v, name = String(v.name || '').trim().replace(/\s+/g, ' ');
      if (!name) throw new Error('Party ka naam likhiye');
      if (env.S.parties.some((p) => normName(p.name) === normName(name))) throw new Error(`“${name}” pehle se parties mein hai`);
      let phone = String(v.phone || '').replace(/\D/g, '');
      if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2);
      if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
      if (phone && !/^[6-9]\d{9}$/.test(phone)) throw new Error('Mobile number 10 digit ka hona chahiye');
      const gstin = String(v.gstin || '').replace(/\s/g, '').toUpperCase();
      if (gstin && !GSTIN_RE.test(gstin)) throw new Error('GSTIN sahi nahi (15 characters, jaise 09ABCDE1234F1Z5)');
      const pin = String(v.pincode || '').trim();
      if (pin && !/^\d{6}$/.test(pin)) throw new Error('Pincode 6 digit ka');
      const opening = num(v.opening);
      if (opening < 0) throw new Error('Opening balance 0 ya zyada');
      const rowData = { client_id: env.c.id, name, phone: phone || null, gstin: gstin || null, address: String(v.address || '').trim() || null, pincode: pin || null, udhaar_balance: r2(opening) };
      if (gstin) rowData.state_code = Number(gstin.slice(0, 2));
      const { error } = await PK.sb.from('parties').insert(rowData);
      if (error) throw new Error(error.message);
      await env.refresh();
      d.after = [{ label: `${name.split(' ')[0]} ka bill banao`, prefill: `${name} ko ` }, { label: 'Sab parties', act: 'list_parties', args: {} }];
      if (opening > 0) d.after.unshift({ label: `${name.split(' ')[0]} ka udhaar`, act: 'check_udhaar', args: { party_name: name } });
      return `✅ Nayi party: <b>${esc(name)}</b><br><span class="text-sm text-slate-600">${[phone, gstin, rowData.address, pin].filter(Boolean).map(esc).join(' · ') || 'Phone / GSTIN baad mein Parties page par jod sakte hain'}</span>${opening > 0 ? `<br><span class="text-sm">Opening balance (udhaar): <b class="text-red-600">${rs(opening)}</b></span>` : ''}`;
    },
  };
  D.list_parties = {
    start(d, env) {
      const S = env.S, q = d.args.search;
      let ps;
      if (q) {
        const digits = String(q).replace(/\D/g, '');
        const fuzzy = P().matchParty(q, S.parties).candidates.map((c) => c.party);
        const sub = S.parties.filter((p) => p.name.toLowerCase().includes(String(q).toLowerCase()) || (digits.length >= 4 && String(p.phone || '').includes(digits)));
        ps = [...new Set([...sub, ...fuzzy])];
      } else ps = [...S.parties].sort((a, b) => a.name.localeCompare(b.name));
      d.ids = ps.map((p) => String(p.id)); d.status = 'info';
    },
    html(d, idx, env) {
      const ps = d.ids.map((id) => env.S.parties.find((p) => String(p.id) === id)).filter(Boolean);
      const shown = ps.slice(0, 30);
      return `${head('👥', d.args.search ? `Parties: “${esc(d.args.search)}”` : `Sab parties (${nf(ps.length)})`, d)}
        ${shown.length ? list(shown.map((p) => row(`<b>${esc(p.name)}</b><span class="block text-[11px] text-slate-500">${esc([p.phone, p.gstin].filter(Boolean).join(' · ') || '—')}</span>`, `<span class="${num(p.udhaar_balance) > 0 ? 'text-red-600 font-bold' : 'text-slate-500'}">${rs(p.udhaar_balance)}</span><span class="block text-[10px] text-slate-500">udhaar</span>`)))
          + (ps.length > shown.length ? `<p class="text-xs text-slate-500">+${nf(ps.length - shown.length)} aur — Parties page par dekhiye</p>` : '')
          : '<p class="text-sm text-slate-600">Koi party nahi mili.</p>'}
        <div class="flex flex-wrap gap-1.5 pt-1">${newBtn(idx, 'add_party', { name: d.args.search && !ps.length ? d.args.search : '' }, '+ Nayi party', 'green')}${btn(`data-ba="go" data-view="parties" data-i="${idx}"`, 'Parties page', 'gray')}</div>`;
    },
  };

  /* =====================================================================
     6. UDHAAR — check (one / all) + add manual udhaar
     ===================================================================== */
  D.check_udhaar = {
    async start(d, env) {
      d.status = 'info'; d.pid = ''; d.cands = []; d.bills = [];
      const name = d.args.party_name;
      if (!name) return;
      const pm = partyPick(name, env.S);
      if (!pm.match) { d.cands = (pm.candidates || []).slice(0, 4).map((c) => String(c.party.id)); return; }
      d.pid = String(pm.match.id);
      try {
        const rows = await PK.db.run(PK.sb.from('bills').select('invoice_no,party_name,sale_date,total_amount,paid_amount,payment_status').eq('client_id', env.c.id).eq('party_name', pm.match.name).in('payment_status', ['udhaar', 'partial', 'pending']).order('sale_date', { ascending: false }).limit(300));
        d.bills = invoicesOf(rows).map((g) => ({ invoice_no: g.invoice_no, date: g.sale_date, total: g.total, due: r2(g.total - g.paid) })).filter((g) => g.due > 0).slice(0, 5);
      } catch (e) { d.bills = []; }
    },
    html(d, idx, env) {
      const S = env.S;
      if (d.args.party_name && !d.pid) {
        const cands = d.cands.map((id) => S.parties.find((p) => String(p.id) === id)).filter(Boolean);
        return `${head('📒', 'Udhaar check', d)}<p class="text-sm">“${esc(d.args.party_name)}” — ${cands.length ? 'kaunsi party?' : 'party nahi mili.'}</p>
          <div class="flex flex-wrap gap-1.5">${cands.map((p) => btn(`data-ba="pick-party" data-pid="${esc(p.id)}" data-i="${idx}"`, esc(p.name))).join('')}${btn(`data-ba="new" data-act="check_udhaar" data-args="{}" data-i="${idx}"`, 'Sab ka udhaar', 'gray')}</div>`;
      }
      if (d.pid) {
        const p = S.parties.find((x) => String(x.id) === d.pid);
        if (!p) return '<p class="text-sm">Party ab list mein nahi hai.</p>';
        const bal = num(p.udhaar_balance), ph = String(p.phone || '').replace(/\D/g, '').slice(-10);
        const msg = `Namaste ${p.name} ji, ${env.c.business_name} mein aapka ${rs(bal)} baaki hai. Kripya jaldi bhugtan karein. Dhanyavaad!`;
        return `${head('📒', esc(p.name), d)}
          <div class="text-2xl font-extrabold ${bal > 0 ? 'text-red-600' : 'text-emerald-600'}">${rs(bal)}</div><div class="text-xs text-slate-500">${bal > 0 ? 'baaki udhaar / pending' : 'Koi udhaar nahi 👍'}${p.phone ? ` · ${esc(p.phone)}` : ''}</div>
          ${d.bills.length ? `<div class="text-xs font-semibold text-slate-500 pt-1">Baaki bills</div>${list(d.bills.map((b) => row(`<span class="font-mono text-xs">${esc(b.invoice_no)}</span> <span class="text-[11px] text-slate-500">${esc(PK.u.fmtDate(b.date))}</span>`, `<b>${rs(b.due)}</b><span class="text-[11px] text-slate-500"> / ${rs(b.total)}</span>`)))}` : ''}
          <div class="flex flex-wrap gap-1.5 pt-1">
            ${bal > 0 ? btn(`data-ba="new" data-act="record_payment" data-args="${esc(JSON.stringify({ party_name: p.name, amount: bal }))}" data-i="${idx}"`, 'Payment lo', 'green') : ''}
            ${newBtn(idx, 'add_udhaar', { party_name: p.name }, '+ Udhaar jodo', 'orange')}
            ${bal > 0 && ph.length === 10 ? link(`https://wa.me/91${ph}?text=${encodeURIComponent(msg)}`, 'WhatsApp reminder') : ''}</div>`;
      }
      const due = S.parties.filter((p) => num(p.udhaar_balance) > 0).sort((a, b) => num(b.udhaar_balance) - num(a.udhaar_balance));
      const total = due.reduce((s, p) => s + num(p.udhaar_balance), 0);
      return `${head('📒', 'Kiska kitna udhaar baaki', d)}
        <div class="text-xl font-extrabold text-red-600">${rs(total)} <span class="text-xs font-semibold text-slate-500">${nf(due.length)} parties se lena</span></div>
        ${due.length ? list(due.slice(0, 20).map((p) => row(`<b>${esc(p.name)}</b>${p.phone ? `<span class="block text-[11px] text-slate-500">${esc(p.phone)}</span>` : ''}`, `<b class="text-red-600">${rs(p.udhaar_balance)}</b>`))) + (due.length > 20 ? `<p class="text-xs text-slate-500">+${nf(due.length - 20)} aur</p>` : '') : '<p class="text-sm text-slate-600">Kisi ka udhaar baaki nahi 👍</p>'}
        <div class="pt-1">${btn(`data-ba="go" data-view="parties" data-i="${idx}"`, 'Parties / Udhaar page', 'gray')}</div>`;
    },
  };
  D.add_udhaar = {
    start(d, env) {
      const a = d.args, pm = partyPick(a.party_name, env.S);
      d.v = { pid: pm.match ? String(pm.match.id) : '', amount: a.amount ?? '', note: a.note || '' };
      d.cands = (pm.candidates || []).slice(0, 4).map((c) => String(c.party.id));
      d.spoken = a.party_name ? title(a.party_name) : '';
    },
    html(d, idx, env) {
      const S = env.S, v = d.v, p = S.parties.find((x) => String(x.id) === v.pid);
      const partyHtml = p
        ? `<div class="text-sm">Party: <b>${esc(p.name)}</b> · abhi ${rs(p.udhaar_balance)} ${btn(`data-ba="unpick-party" data-i="${idx}"`, 'badlo', 'gray')}</div>`
        : `<div class="rounded-xl bg-amber-50 border border-amber-200 p-2 text-sm space-y-1.5"><div>${d.spoken ? `“${esc(d.spoken)}” — kaunsi party?` : 'Party chuniye:'}</div>
            <div class="flex flex-wrap gap-1.5">${d.cands.map((id) => S.parties.find((x) => String(x.id) === id)).filter(Boolean).map((x) => btn(`data-ba="pick-party" data-pid="${esc(x.id)}" data-i="${idx}"`, esc(x.name))).join('')}
              ${d.spoken ? newBtn(idx, 'add_party', { name: d.spoken }, `+ Nayi party “${esc(d.spoken)}”`, 'green') : ''}</div>
            ${select(idx, 'pid', 'Ya list se chuniye', [['', '— party —'], ...S.parties.map((x) => [x.id, x.name])], v.pid)}</div>`;
      return `${head('📒', 'Udhaar jodo (bina bill)', d)}${partyHtml}
        <div class="grid grid-cols-2 gap-1.5">${field(idx, 'amount', 'Amount ₹', v.amount, { type: 'number' })}${field(idx, 'note', 'Note (optional)', v.note, { max: 120, ph: 'purana hisaab' })}</div>
        ${p && num(v.amount) > 0 ? `<p class="text-xs text-slate-600">Udhaar ${rs(p.udhaar_balance)} → <b>${rs(num(p.udhaar_balance) + num(v.amount))}</b></p>` : ''}
        ${errLine(d)}${saveRow(idx, 'Udhaar jodo')}`;
    },
    async save(d, env) {
      const p = env.S.parties.find((x) => String(x.id) === String(d.v.pid));
      if (!p) throw new Error('Party chuniye');
      const amt = num(d.v.amount);
      if (!(amt > 0)) throw new Error('Amount likhiye');
      const { data, error } = await PK.sb.rpc('pk_add_udhaar', { p_client: String(env.c.id), p_party_name: p.name, p_amount: amt, p_note: String(d.v.note || '').trim() || null });
      if (error) throw new Error(missingFn(error.message) ? UPGRADE : error.message);
      await env.refresh();
      d.after = [{ label: `${p.name.split(' ')[0]} ka udhaar`, act: 'check_udhaar', args: { party_name: p.name } }];
      return `📒 <b>${esc(p.name)}</b> ke khate mein ${rs(amt)} udhaar joda.<br><span class="text-sm">Ab kul udhaar: <b class="text-red-600">${rs(data && data.party_udhaar)}</b></span>`;
    },
  };

  /* =====================================================================
     7. STAFF LOGIN — server creates the auth user (api/staff.js → auth.admin.createUser, email_confirm: true)
     ===================================================================== */
  D.add_staff = {
    start(d, env) {
      if (!PK.canManageStaff()) { d.status = 'info'; return; }
      const a = d.args, name = title(a.staff_name);
      d.v = { name, login: a.login_id && LOGIN_RE.test(a.login_id) ? a.login_id : suggestLogin(env.c.business_name, name), password: a.password && a.password.length >= 8 ? a.password : genPassword() };
    },
    html(d, idx, env) {
      if (d.status === 'info') return `${head('🧑‍💼', 'Naya staff', d)}<p class="text-sm">Staff login sirf shop owner bana sakte hain. Apne owner se boliye.</p>`;
      const v = d.v;
      return `${head('🧑‍💼', `Naya staff login — ${esc(env.c.business_name)}`, d)}
        ${field(idx, 'name', 'Staff ka naam', v.name, { max: 40 })}
        <div class="grid grid-cols-2 gap-1.5">
          ${field(idx, 'login', 'User ID', v.login, { max: 32, cls: 'font-mono lowercase' })}
          ${field(idx, 'password', 'Password (min 8)', v.password, { max: 64, cls: 'font-mono' })}
        </div>
        <div class="flex flex-wrap gap-1.5">${btn(`data-ba="regen" data-i="${idx}"`, 'Naya password', 'gray')}</div>
        <p class="text-[11px] text-slate-500">User ID: chhote letters / numbers / . _ - (3–32). Staff bill bana sakta hai, delete nahi kar sakta.</p>
        ${errLine(d)}${saveRow(idx, 'Login banao')}`;
    },
    async save(d, env) {
      const v = d.v;
      const name = String(v.name || '').trim(), login = String(v.login || '').trim().toLowerCase(), pw = String(v.password || '');
      if (!name) throw new Error('Staff ka naam likhiye');
      if (!LOGIN_RE.test(login)) throw new Error('User ID: 3–32 chhote letters / numbers / . _ -');
      if (pw.length < 8) throw new Error('Password kam se kam 8 characters');
      const r = await PK.api('staff', { action: 'create', client_id: env.c.id, login_id: login, password: pw, display_name: name });
      PK.emit('staff:changed');
      const creds = `${env.c.business_name} — Staff Login\nNaam: ${name}\nUser ID: ${login}\nPassword: ${pw}\nLogin: ${loginUrl()}`;
      d.after = [{ label: 'Copy login', copy: creds }, { label: 'WhatsApp pe bhejo', href: `https://wa.me/?text=${encodeURIComponent(creds)}` }, { label: 'Staff Logins page', go: 'staff' }];
      return `✅ Staff login taiyaar: <b>${esc(name)}</b>${r && r.pending ? '<div class="mt-1 rounded-xl bg-amber-50 border border-amber-300 p-2 text-sm text-amber-900">⏳ Approval request Super Admin ko bhej di — approve hote hi yeh login chalu ho jayega.</div>' : ''}
        <div class="mt-1 rounded-xl bg-slate-50 border border-slate-200 p-2 text-sm font-mono">User ID: <b>${esc(login)}</b><br>Password: <b>${esc(pw)}</b></div>
        <div class="text-[11px] text-slate-500">Login page: ${esc(loginUrl())} · password abhi copy kar lijiye (baad mein Staff Logins se reset ho sakta hai)</div>`;
    },
  };

  /* =====================================================================
     8. E-WAY BILL — generate in-app (NIC/GSP API) or open the govt portal with details copied
     ===================================================================== */
  function portalText(g, env) {
    const c = env.c, S = env.S;
    const party = S.parties.find((p) => p.name === g.party_name) || {};
    const lines = g.rows.map((b, i) => {
      const it = S.items.find((x) => String(x.id) === String(b.item_ref)) || S.items.find((x) => x.name === b.item_name) || {};
      const taxable = r2(num(b.total_amount) - num(b.gst_amount)), pct = taxable > 0 ? Math.round((num(b.gst_amount) / taxable) * 100) : 0;
      return `${i + 1}. ${b.item_name} | HSN ${it.hsn_code || '—'} | ${nf(b.qty)} ${it.uqc || it.unit || ''} | Taxable ${rs(taxable)} | GST ${pct}%`;
    });
    const taxable = r2(g.total - g.gst);
    return [`E-Way Bill details — paste into ewaybillgst.gov.in → e-Waybill → Generate New`,
      `Transaction: Outward · Supply · Tax Invoice`,
      `Document No: ${g.invoice_no}    Document Date: ${dmy(g.sale_date)}`,
      `From: ${c.business_name || ''}${c.gstin ? ` · GSTIN ${c.gstin}` : ''}${c.address ? ` · ${c.address}` : ''}${c.place ? `, ${c.place}` : ''}${c.pincode ? ` - ${c.pincode}` : ''}`,
      `To: ${g.party_name}${party.gstin ? ` · GSTIN ${party.gstin}` : ' · GSTIN URP (unregistered)'}${party.address ? ` · ${party.address}` : ''}${party.place ? `, ${party.place}` : ''}${party.pincode ? ` - ${party.pincode}` : ''}`,
      `Items:`, ...lines,
      `Total taxable: ${rs(taxable)}  ·  GST: ${rs(g.gst)} (CGST ${rs(g.gst / 2)} + SGST ${rs(g.gst - r2(g.gst / 2))})  ·  Total invoice value: ${rs(g.total)}`,
    ].join('\n');
  }
  async function loadInvoice(env, invoiceNo) {
    const rows = await PK.db.run(PK.sb.from('bills').select('*').eq('client_id', env.c.id).eq('invoice_no', invoiceNo));
    return invoicesOf(rows)[0] || null;
  }
  async function openPortal(env, invoiceNo) {
    let copied = false;
    if (invoiceNo) {
      const g = await loadInvoice(env, invoiceNo);
      if (g) copied = await copyText(portalText(g, env));
    }
    window.open(PK.EWB_PORTAL || 'https://ewaybillgst.gov.in/', '_blank', 'noopener');
    PK.toast(copied ? 'Bill details copy ho gayi — govt portal par paste kariye' : 'E-Way Bill portal khul raha hai');
  }
  D.eway_bill = {
    async start(d, env) {
      const a = d.args, c = env.c; d.status = 'info'; d.invs = [];
      d.portalOnly = !!a.open_portal && !a.invoice_no && !a.party_name;
      if (d.portalOnly) return;
      let rows = [];
      if (a.invoice_no) rows = await PK.db.run(PK.sb.from('bills').select('*').eq('client_id', c.id).ilike('invoice_no', a.invoice_no));
      if (!rows.length && a.party_name) {
        const pm = partyPick(a.party_name, env.S);
        const pname = pm.match ? pm.match.name : null;
        if (pname) rows = await PK.db.run(PK.sb.from('bills').select('*').eq('client_id', c.id).eq('party_name', pname).order('sale_date', { ascending: false }).limit(100));
        d.partyNote = pname ? '' : `Party “${a.party_name}” nahi mili.`;
      }
      let invs = invoicesOf(rows);
      if (!invs.length) {
        const [gte, lt] = PK.dateBounds(PK.u.addDays(PK.u.today(), -29), PK.u.today());
        const recent = invoicesOf(await PK.db.run(PK.sb.from('bills').select('*').eq('client_id', c.id).gte('sale_date', gte).lt('sale_date', lt).order('sale_date', { ascending: false }).limit(500)));
        const due = recent.filter((g) => g.total > PK.C.EWAY_LIMIT && !ewbActive(g));
        invs = due.length ? due : recent;
        d.listTitle = due.length ? 'In bills ka E-Way Bill baaki hai (₹50,000+)' : 'Haal ke bills';
      }
      d.invs = invs.sort((x, y) => new Date(y.sale_date) - new Date(x.sale_date)).slice(0, a.invoice_no || a.party_name ? 3 : 5)
        .map((g) => ({ invoice_no: g.invoice_no, party_name: g.party_name, sale_date: g.sale_date, total: g.total, items: g.rows.map((r) => `${PK.qtyU(r)} × ${r.item_name}`).join(', '), ewb: ewbActive(g) ? g.eway_bill_no : null }));
    },
    html(d, idx, env) {
      const note = '<p class="text-[11px] text-slate-500">Govt portal mein auto-fill ki suvidha nahi hai — “Portal + copy” bill ki details copy karke portal kholta hai, wahan paste kariye. “Generate” seedha app se E-Way Bill banata hai (E-Way API setup ke saath).</p>';
      const portal = btn(`data-ba="portal" data-i="${idx}"`, 'Govt E-Way portal kholo ↗', 'gray');
      if (d.portalOnly) return `${head('🚚', 'E-Way Bill portal', d)}<div class="flex flex-wrap gap-1.5">${portal}${btn(`data-ba="go" data-view="eway" data-i="${idx}"`, 'E-Way Bills page', 'gray')}</div>${note}`;
      return `${head('🚚', 'E-Way Bill', d)}
        ${d.partyNote ? `<p class="text-xs text-amber-700">${esc(d.partyNote)}</p>` : ''}
        ${d.listTitle ? `<div class="text-xs font-semibold text-slate-500">${esc(d.listTitle)}</div>` : ''}
        ${d.invs.length ? d.invs.map((g) => `<div class="rounded-xl border border-slate-200 p-2 space-y-1">
            <div class="flex justify-between gap-2 text-sm"><span><span class="font-mono text-xs font-semibold">${esc(g.invoice_no)}</span> · <b>${esc(g.party_name)}</b><span class="block text-[11px] text-slate-500">${esc(PK.u.fmtDate(g.sale_date))} · ${esc(g.items)}</span></span><b class="whitespace-nowrap">${rs(g.total)}</b></div>
            <div class="text-[11px] ${g.ewb ? 'text-emerald-700' : g.total > PK.C.EWAY_LIMIT ? 'text-amber-700' : 'text-slate-500'} font-semibold">${g.ewb ? `E-Way Bill ✓ ${esc(g.ewb)}` : g.total > PK.C.EWAY_LIMIT ? 'E-Way Bill zaroori (₹50,000+)' : '₹50,000 se kam — E-Way optional'}</div>
            <div class="flex flex-wrap gap-1.5">${btn(`data-ba="ewb-gen" data-inv="${esc(g.invoice_no)}" data-i="${idx}"`, g.ewb ? 'E-Way slip dekho' : 'Generate E-Way Bill', 'orange')}${g.ewb ? '' : btn(`data-ba="ewb-portal" data-inv="${esc(g.invoice_no)}" data-i="${idx}"`, 'Portal + copy details ↗', 'gray')}${btn(`data-ba="print" data-inv="${esc(g.invoice_no)}" data-i="${idx}"`, 'Bill', 'gray')}</div>
          </div>`).join('') : '<p class="text-sm text-slate-600">Koi bill nahi mila. Pehle bill banaiye.</p>'}
        <div class="flex flex-wrap gap-1.5">${portal}</div>${note}`;
    },
  };

  /* =====================================================================
     9. BILL CARD — shown right after a sale is saved
     ===================================================================== */
  D.bill_card = {
    start(d) { d.status = 'done'; },
    doneHtml(d, idx, env) {
      const b = d.bill, c = env.c;
      const party = env.S.parties.find((p) => p.name === b.party_name) || {};
      const ph = String(party.phone || '').replace(/\D/g, '').slice(-10);
      const big = b.total > PK.C.EWAY_LIMIT;
      return `<div class="space-y-1.5 min-w-[240px]">
        <div class="flex items-center justify-between gap-2"><div class="font-semibold">🧾 Bill <span class="font-mono text-sm">${esc(b.invoice_no)}</span></div>${PK.badge(b.status === 'udhaar' ? 'red' : b.status === 'paid' ? 'green' : b.status === 'partial' ? 'blue' : 'amber', b.status === 'udhaar' ? 'Udhaar' : b.status === 'paid' ? 'Paid' : b.status === 'partial' ? `Partial · ${rs(b.due)} baaki` : 'Payment pending')}</div>
        <div class="text-sm"><b>${esc(b.party_name)}</b> · ${esc(PK.u.fmtDate(b.date))}</div>
        ${list(b.lines.map((l) => row(`${nf(l.qty)} ${esc(l.unit || '')} ${esc(l.name)} × ${rs(l.rate)}${l.gstPct ? ` <span class="text-[11px] text-slate-500">+${l.gstPct}% GST</span>` : ''}`, `<b>${rs(l.amount)}</b>`)))}
        <div class="flex justify-between font-bold border-t border-slate-200 pt-1"><span>Kul / Total</span><span>${rs(b.total)}</span></div>
        <div class="text-[11px] text-slate-500">Stock kam ho gaya${b.status === 'udhaar' ? ` · ${rs(b.total)} ${esc(b.party_name)} ke udhaar mein` : ''}</div>
        ${big ? '<div class="text-xs font-semibold text-amber-700">₹50,000 se zyada — E-Way Bill zaroori</div>' : ''}
        ${d.gone ? goneNote(d.gone) : `${invActions(b.invoice_no, idx, { rows: [] })}
        <div class="flex flex-wrap gap-1.5">
          ${btn(`data-bill-share="${idx}"`, '📄 WhatsApp par PDF', 'green')}
          ${btn(`data-ba="ewb-gen" data-inv="${esc(b.invoice_no)}" data-i="${idx}"`, 'Generate E-Way Bill', 'orange')}
          ${btn(`data-ba="ewb-portal" data-inv="${esc(b.invoice_no)}" data-i="${idx}"`, 'E-Way portal ↗', 'gray')}
        </div>`}</div>`;
    },
  };

  /* =====================================================================
     10. FIND A BILL BY NUMBER — show / delete / modify / print (v7)
     ===================================================================== */
  const INV = () => PK.invoice;
  /** 🗑 Delete kare · ✏️ Modify kare · 🖨 Print kare — permission / E-Way rules from invoice-tools.js */
  function invActions(invNo, idx, g) {
    const I = INV(), canDel = I.can('delete', g), canEdit = I.can('edit', g), locked = I.locked(g);
    const b3 = (act, icon, label, tone, ok, why) => `<button type="button" data-ba="${act}" data-inv="${esc(invNo)}" data-i="${idx}" ${ok ? '' : `disabled title="${esc(why)}" aria-disabled="true"`}
      class="inline-flex items-center justify-center gap-1 text-xs font-bold rounded-xl px-2 min-h-[38px] border ${ok ? TONE[tone] : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'}"><span aria-hidden="true">${ok ? icon : '🔒'}</span>${label}</button>`;
    return `<div class="grid grid-cols-3 gap-1.5 pt-1" role="group" aria-label="Bill ${esc(invNo)} actions">
      ${b3('inv-del', '🗑', 'Delete kare', 'red', canDel, 'Aapko bill delete karne ki permission nahi hai (Access mein owner / Super Admin de sakte hain)')}
      ${b3('inv-edit', '✏️', locked ? 'Modify (vehicle)' : 'Modify kare', 'blue', canEdit, 'Aapko bill edit karne ki permission nahi hai')}
      ${b3('inv-print', '🖨', 'Print kare', 'ink', true, '')}</div>`;
  }
  const goneNote = (gone) => `<div class="rounded-xl bg-slate-100 border border-slate-200 p-2 text-sm">🗑 Bill <b class="font-mono">${esc(gone.invoice_no)}</b> delete ho gaya${gone.retired ? ' · number <b>retire</b> (E-Way Bill tha)' : ' · yeh number agle naye bill ko milega'}.</div>`;

  D.show_invoice = {
    async start(d, env) {
      d.status = 'info'; d.choices = []; d.recent = [];
      const a = d.args, I = INV();
      if (!I || !I.find) { d.err = 'invoice-tools.js load nahi hua — page refresh kariye'; return; }
      let invNo = null;
      if (a.invoice_no) {
        const r = await I.find(env.c.id, a.invoice_no);
        if (r.invoice_no) invNo = r.invoice_no;
        else if (r.choices) { d.choices = r.choices; d.note = `“${a.invoice_no}” se ${r.choices.length} bill milte hain — kaunsa?`; }
        else { d.note = `Bill “${a.invoice_no}” nahi mila.`; d.recent = await I.recent(env.c.id); }
      } else if (a.party_name) {
        const pm = partyPick(a.party_name, env.S);
        const pname = pm.match ? pm.match.name : null;
        if (!pname) d.note = `Party “${a.party_name}” nahi mili.`;
        d.recent = await I.recent(env.c.id, pname, pname ? 5 : 6);
        if (pname && d.recent.length) { invNo = d.recent[0].invoice_no; d.recent = d.recent.slice(1, 4); d.olderTitle = `${pname} ke purane bills`; }
        else if (pname) d.note = `${pname} ka koi bill nahi mila.`;
      } else { d.recent = await I.recent(env.c.id); d.note = 'Kaunsa bill? Number boliye / likhiye, ya neeche se chuniye:'; }
      if (invNo) { d.g = await I.load(env.c.id, invNo); d.inv = invNo; }
      if (d.g && d.name === 'delete_invoice') d.autorun = 'inv-del';
      if (d.g && d.name === 'edit_invoice') d.autorun = 'inv-edit';
      if (d.g && d.name === 'show_invoice' && a.print) d.autorun = 'inv-print';
    },
    html(d, idx, env) {
      const pick = (list) => `<div class="flex flex-wrap gap-1.5">${list.map((x) => btn(`data-ba="inv-open" data-inv="${esc(x.invoice_no || x)}" data-i="${idx}"`, x.invoice_no ? `<span class="font-mono">${esc(x.invoice_no)}</span> · ${esc(x.party_name)} · ${rs(x.total)}` : `<span class="font-mono">${esc(x)}</span>`, 'gray')).join('')}</div>`;
      const intent = d.name === 'delete_invoice' ? '🗑 Bill delete' : d.name === 'edit_invoice' ? '✏️ Bill modify' : '🧾 Bill details';
      if (d.err) return `${head('🧾', intent, d)}${errLine(d)}`;
      if (!d.g) {
        return `${head('🧾', intent, d)}${d.note ? `<p class="text-sm">${esc(d.note)}</p>` : ''}
          ${d.choices.length ? pick(d.choices) : ''}${d.recent.length ? `<div class="text-xs font-semibold text-slate-500 pt-1">Haal ke bills</div>${pick(d.recent)}` : ''}`;
      }
      const g = d.g, c = env.c, r0 = g.rows[0];
      if (d.gone) return `${head('🧾', `Bill ${esc(g.invoice_no)}`, d)}${goneNote(d.gone)}`;
      const party = env.S.parties.find((p) => p.name === g.party_name) || {};
      const ps = PK.payState ? PK.payState(g) : { status: r0.payment_status || 'udhaar', paid: num(r0.paid_amount), due: Math.max(0, r2(g.total - num(r0.paid_amount))) };
      const tone = ps.status === 'paid' ? 'green' : ps.status === 'partial' ? 'blue' : ps.status === 'pending' ? 'amber' : 'red';
      const label = ps.status === 'paid' ? 'Paid' : ps.status === 'partial' ? 'Partial' : ps.status === 'pending' ? 'Payment pending' : 'Udhaar';
      const ewb = g.rows.find((r) => r.eway_bill_no);
      const lines = g.rows.map((r) => { const tx = r2(num(r.total_amount) - num(r.gst_amount)); const pct = tx > 0 ? Math.round((num(r.gst_amount) / tx) * 100) : 0;
        return row(`${esc(PK.qtyU(r))} ${esc(r.item_name)} × ${rs(r.rate)}${pct ? ` <span class="text-[11px] text-slate-500">+${pct}% GST</span>` : ''}`, `<b>${rs(r.total_amount)}</b>`); });
      return `<div class="space-y-1.5 min-w-[250px]">
        <div class="flex items-center justify-between gap-2"><div class="font-semibold">🧾 Bill <span class="font-mono text-sm">${esc(g.invoice_no)}</span></div>${PK.badge(tone, label)}</div>
        ${d.ai ? '<div class="text-[10px] font-bold text-violet-600 -mt-1">AI se samjha</div>' : ''}
        <div class="text-sm"><b>${esc(g.party_name)}</b>${party.phone ? ` · ${esc(party.phone)}` : ''}${party.gstin ? ` · <span class="font-mono text-xs">${esc(party.gstin)}</span>` : ''}</div>
        <div class="text-xs text-slate-500">${esc(PK.u.fmtDate(g.sale_date))}${g.by ? ` · banaya: ${esc(g.by)}` : ''}${r0.edited_by_name ? ` · edit: ${esc(r0.edited_by_name)}` : ''}</div>
        ${list(lines)}
        ${g.gst > 0 ? row('<span class="text-slate-500">Taxable · GST</span>', `${rs(r2(g.total - g.gst))} · ${rs(g.gst)}`, 'text-xs') : ''}
        <div class="flex justify-between font-bold border-t border-slate-200 pt-1"><span>Kul / Total</span><span>${rs(g.total)}</span></div>
        <div class="text-xs ${ps.due > 0 ? 'text-red-600 font-semibold' : 'text-emerald-700'}">${ps.paid > 0 ? `Mila ${rs(ps.paid)} · ` : ''}${ps.due > 0 ? `Baaki ${rs(ps.due)}` : 'Poora mil gaya'}</div>
        ${ewb ? `<div class="text-xs font-semibold ${ewb.eway_status === 'CANCELLED' ? 'text-slate-500' : 'text-emerald-700'}">E-Way Bill ${esc(ewb.eway_bill_no)}${ewb.eway_status === 'CANCELLED' ? ' (cancelled)' : ' ✓ — bill locked, sirf vehicle / transport ID badal sakte hain'}</div>` : g.total > PK.C.EWAY_LIMIT ? '<div class="text-xs font-semibold text-amber-700">₹50,000 se zyada — E-Way Bill zaroori</div>' : ''}
        ${d.name === 'delete_invoice' && !I_can(g, 'delete') ? '<p class="text-xs text-red-700">Aapko yeh bill delete karne ki permission nahi hai.</p>' : ''}
        ${invActions(g.invoice_no, idx, g)}
        ${d.recent && d.recent.length ? `<div class="text-[11px] font-semibold text-slate-500 pt-1">${esc(d.olderTitle || 'Aur bills')}</div>${pick(d.recent)}` : ''}
      </div>`;
    },
  };
  const I_can = (g, kind) => INV().can(kind, g);
  D.delete_invoice = D.show_invoice;
  D.edit_invoice = D.show_invoice;

  /** Runs one of the 3 bill buttons. m = the chat message holding the card. */
  async function invAction(act, invNo, m, env) {
    const I = INV(), c = env.c;
    if (act === 'inv-print') return I.print(c.id, invNo);
    let g;
    try { g = await I.load(c.id, invNo); } catch (e) { return PK.toast(e.message, 'error'); }
    if (!g) { PK.toast(`Bill ${invNo} ab nahi hai (shayad delete ho chuka)`, 'warn'); return; }
    if (act === 'inv-del') {
      if (!I.can('delete', g)) return PK.toast('Aapko is bill ko delete karne ki permission nahi hai', 'warn');
      return I.remove(g, async (r) => {
        if (m && m.data) { m.data.gone = { invoice_no: invNo, retired: !!(r && r.retired) }; }
        await env.refresh();
        env.push({ from: 'bot', text: `🗑 Bill ${invNo} delete ho gaya — stock wapas, udhaar adjust.${r && r.retired ? ' Number retire hua (E-Way Bill tha).' : ' Yeh number agle bill ko milega.'}` });
      });
    }
    if (act === 'inv-edit') {
      if (!I.can('edit', g)) return PK.toast('Aapko bill edit karne ki permission nahi hai', 'warn');
      return I.edit(g, async (r) => {
        const newNo = (r && r.invoice_no) || invNo;
        if (m && m.data) {
          if (m.data.name === 'bill_card') { m.data.name = 'show_invoice'; m.data.args = {}; m.data.recent = []; m.data.choices = []; m.status = 'info'; }
          try { m.data.g = await I.load(c.id, newNo); m.data.inv = newNo; } catch (e) { /* keep old */ }
        }
        await env.refresh();
        env.push({ from: 'bot', text: `✏️ Bill ${newNo} update ho gaya${r && r.total !== undefined ? ` · naya total ${rs(r.total)}` : ''}.` });
      });
    }
  }

  /* =====================================================================
     Public API used by whatsapp-bot.js
     ===================================================================== */
  A.has = (name) => !!D[name];

  /** Creates the card for one action and pushes it into the chat. */
  A.start = async (call, env, ai) => {
    const def = D[call.name];
    if (!def) return null;
    const m = { from: 'bot', kind: 'ba', status: 'pending', data: { name: call.name, args: call.args || {}, ai: !!ai, v: {} } };
    try { await def.start(m.data, env); } catch (e) { m.data.err = e.message || String(e); }
    m.status = m.data.status || 'pending';
    env.push(m);
    // "GT-0012 delete karo" / "edit karo" / "print karo" → open the confirmation / edit form / print at once
    if (m.data.autorun && m.data.g) { const run = m.data.autorun; delete m.data.autorun; setTimeout(() => invAction(run, m.data.g.invoice_no, m, env).then(() => env.draw()), 60); }
    return m;
  };
  /** WhatsApp text of a bill (bill card "Share" + the v10.5 "WhatsApp par bhejun?" card) */
  /** v12.1: WhatsApp message with the bill PDF link (short — the PDF has all the lines) */
  A.sharePdfText = (b, c, url) => `*${c.business_name || ''}*\nBill: ${b.invoice_no} · ${PK.u.fmtDate(b.date)}\nParty: ${b.party_name}\nTotal: *${rs(b.total)}*${b.status === 'paid' ? ' · Paid ✓' : num(b.due) > 0 ? ` · Baaki ${rs(b.due)}` : ''}\n\n📄 Bill PDF: ${url}\n\nDhanyavaad!`;
  A.shareText = (b, c) => `*${c.business_name || ''}*\nBill: ${b.invoice_no}\nDate: ${PK.u.fmtDate(b.date)}\nParty: ${b.party_name}\n\n${(b.lines || []).map((l) => `• ${nf(l.qty)} ${l.unit || ''} ${l.name} @ ${rs(l.rate)} = ${rs(l.amount)}`).join('\n')}\n\n*Total: ${rs(b.total)}*${b.status === 'paid' ? '\nPayment: Paid ✓' : num(b.due) > 0 ? `\nBaaki: ${rs(b.due)}` : ''}\n\nDhanyavaad!`;
  A.billCard = (bill, env) => env.push({ from: 'bot', kind: 'ba', status: 'done', data: { name: 'bill_card', args: {}, bill } });

  A.html = (m, idx, env) => {
    const d = m.data, def = D[d.name];
    if (!def) return '';
    if (m.status === 'saving') return '<p class="text-sm text-slate-500">Saving…</p>';
    if (m.status === 'cancelled') return '<p class="text-sm text-slate-500">Theek hai, cancel kar diya.</p>';
    if (m.status === 'done') {
      if (def.doneHtml) return def.doneHtml(d, idx, env);
      const after = (d.after || []).map((a, k) => a.href ? link(a.href, esc(a.label))
        : btn(`data-ba="after" data-k="${k}" data-i="${idx}"`, esc(a.label), a.copy ? 'gray' : 'blue')).join('');
      return `<div class="text-[15px] space-y-1.5 min-w-[220px]">${d.result || '✅ Ho gaya'}${after ? `<div class="flex flex-wrap gap-1.5 pt-1">${after}</div>` : ''}</div>`;
    }
    return `<div class="text-[15px] space-y-1.5 min-w-[240px] max-w-[360px]">${def.html(d, idx, env)}</div>`;
  };

  /** Keeps typed values when the chat re-draws. */
  A.input = (el, env) => {
    const m = env.msgs()[Number(el.dataset.i)];
    if (!m || m.kind !== 'ba' || !m.data.v) return;
    m.data.v[el.dataset.baF] = el.value;
    if (el.dataset.baF === 'pid' && el.tagName === 'SELECT') { m.data.err = ''; env.draw(); }
  };

  A.save = async (m, env) => {
    if (!m || m.kind !== 'ba' || m.status !== 'pending') return;
    const def = D[m.data.name];
    if (!def.save) return;
    m.data.err = ''; m.status = 'saving'; env.draw();
    try { m.data.result = await def.save(m.data, env); m.status = 'done'; }
    catch (e) { m.status = 'pending'; m.data.err = e.message || String(e); }
    env.draw();
  };
  A.cancel = (m, env) => { if (m && m.status === 'pending') { m.status = 'cancelled'; env.draw(); } };

  A.click = async (el, env) => {
    const idx = Number(el.dataset.i), m = env.msgs()[idx], d = m && m.data;
    if (!m) return;
    switch (el.dataset.ba) {
      case 'save': return A.save(m, env);
      case 'cancel': return A.cancel(m, env);
      case 'new': { let args = {}; try { args = JSON.parse(el.dataset.args || '{}'); } catch (e) { args = {}; } return env.dispatch({ name: el.dataset.act, args }); }
      case 'after': {
        const a = (d.after || [])[Number(el.dataset.k)]; if (!a) return;
        if (a.copy) return PK.toast((await copyText(a.copy)) ? 'Copy ho gaya' : 'Copy nahi hua — haath se likh lijiye', 'info');
        if (a.go) return PK.show(a.go);
        if (a.prefill) return env.prefill(a.prefill);
        return env.dispatch({ name: a.act, args: a.args || {} });
      }
      case 'go': return PK.show(el.dataset.view);
      case 'pick': d.v.key = el.dataset.k; d.err = ''; return env.draw();
      case 'unpick': d.v.key = ''; return env.draw();
      case 'pick-party':
        if (d.name === 'check_udhaar') { const p = env.S.parties.find((x) => String(x.id) === el.dataset.pid); if (p) { d.args = { party_name: p.name }; await D.check_udhaar.start(d, env); } return env.draw(); }
        d.v.pid = el.dataset.pid; d.err = ''; return env.draw();
      case 'unpick-party': d.v.pid = ''; return env.draw();
      case 'regen': d.v.password = genPassword(); return env.draw();
      case 'print': return PK.showBill({ client_id: env.c.id, invoice_no: el.dataset.inv });
      case 'inv-del': case 'inv-edit': case 'inv-print': { if (el.disabled) return; await invAction(el.dataset.ba, el.dataset.inv, m, env); return env.draw(); }
      case 'inv-open': {
        const inv = el.dataset.inv;
        if (d && (d.name === 'show_invoice' || d.name === 'delete_invoice' || d.name === 'edit_invoice') && !d.g) {
          d.args = { ...d.args, invoice_no: inv };
          try { await D.show_invoice.start(d, env); } catch (e) { d.err = e.message; }
          env.draw();
          if (d.autorun && d.g) { const run = d.autorun; delete d.autorun; await invAction(run, d.g.invoice_no, m, env); env.draw(); }
          return;
        }
        return env.dispatch({ name: 'show_invoice', args: { invoice_no: inv } });
      }
      case 'portal': return openPortal(env, null);
      case 'ewb-portal': return openPortal(env, el.dataset.inv);
      case 'ewb-gen': {
        if (!PK.ewayGenerate) return PK.toast('E-Way module load nahi hua', 'error');
        const inv = el.dataset.inv;
        return PK.ewayGenerate(inv, async (r) => {
          await env.refresh();
          env.push({ from: 'bot', text: `🚚 E-Way Bill ${r.eway_bill_no} ban gaya — bill ${inv}${r.eway_valid_upto ? ` · valid ${r.eway_valid_upto}` : ''}.` });
        });
      }
      default:
    }
  };

  /* =====================================================================
     Offline router — used when GEMINI_API_KEY is not set (or AI is busy).
     Returns one action, or null → the sale / payment parser handles it.
     ===================================================================== */
  const KW = {
    help: /^(help|madad|menu|commands?|kya kya|aap kya|tum kya|options)\b/,
    eway: /(e[\s-]?way|eway|ee[\s-]?ve|ewb|ई-?वे)/,
    staff: /\b(staff|staph|karmchari|karamchari|employee|operator|munim|munshi|worker|naukar)\b/,
    godown: /\b(godowns?|godam|godaam|gowdown|warehouses?|veyarahaus|gudam)\b/,
    party: /\b(party|parti|partee|parties|customers?|grahak|buyers?|kharidar)\b/,
    udhaar: /\b(udhaar|udhar|udhaari|baaki|baki|bakee|baqee|balance|bailens|bakaya|due|dues|outstanding|hisab|hisaab|khata|khate)\b/,
    rate: /\b(rate|ret|bhav|bhaav|daam|dam|price|keemat|kimat)\b/,
    stock: /\b(stock|stok|stak|inventory|bacha|bache|bachi|available)\b/,
    item: /\b(item|items|aaitam|aitam|product|saman|samaan|maal|mal)\b/,
    add: /\b(add|set|setup|kholo|khol|shuru|register|jodo|joro|jod|jodna|jodiye|banao|banaa|bana|banado|banaiye|naya|nayi|naee|nai|new|create|daalo|dalo|likho|chadhao|chadao)\b/,
    list: /\b(list|dikhao|dikha|dikhaiye|sab|sabhi|sabhee|saare|kitne|kitane|kaun|konse|kaunse|batao|bataiye|show|all|search|dhundo|dhoondo)\b/,
    low: /\b(low|kam|khatam|khatm|short|kami)\b/,
    change: /\b(kar|karo|kardo|kariye|badlo|badalo|badal|change|update|set|rakho|rakh)\b/,
    purchase: /\b(kharid|khareed|purchase|buying|lagat)\b/,
    portal: /\b(portal|site|website|kholo|open)\b/,
    sale: /\b(diya|diye|di|becha|beche|bechi|bheja|bheje|jama|mile|mila|received|sold)\b/,
    bill: /\b(bill|bil|bills|invoice|invoic|invoices|inv|parchi|raseed|rasid)\b/,
    del: /\b(delete|delet|dilit|dileet|dlt|hatao|hata|hatado|hata do|mitao|mita|mitado|remove|nikalo|cancel|radd|udao|uda do)\b/,
    edit: /\b(edit|edt|modify|modifai|sudharo|sudhar|sudhaar|theek|thik|correct|galat|badlo|badalo|change)\b/,
    print: /\b(print|prnt|chhapo|chapo|chhaapo|printout)\b/,
    latest: /\b(last|latest|aakhri|akhri|pichla|pichhla|recent|naya wala)\b/,
  };
  const STOP = new Set(('help madad menu e-way eway ewb ee-ve way bill bil banao banaa bana banado banaiye generate karo kar kardo kariye do de dena chahiye chahie ke liye liya lo ' +
    'staff staph karmchari karamchari employee operator munim munshi worker naukar login id password user ' +
    'godown godowns godam godaam gowdown warehouse warehouses veyarahaus gudam party parti partee parties customer customers grahak buyer buyers kharidar ' +
    'udhaar udhar udhaari baaki baki bakee baqee balance bailens bakaya due dues outstanding hisab hisaab khata khate ' +
    'rate ret bhav bhaav daam dam price keemat kimat stock stok stak inventory bacha bache bachi available item items aaitam aitam product saman samaan maal mal ' +
    'add jodo joro jod jodna jodiye naya nayi naee nai new create daalo dalo likho chadhao chadao list dikhao dikha dikhaiye sab sabhi sabhee saare kitne kitane kitna kitana kaun konse kaunse batao bataiye show all search dhundo dhoondo ' +
    'low kam khatam khatm short kami badlo badalo badal change update set rakho rakh kharid khareed purchase buying lagat portal site website kholo open ' +
    'kis kiska kiske kiski kisse kisko kaunsa kaunsi koi sabka sabke logon log poora pura poori puri saara sara saari sari full complete total entire whole overall pure ' +
    'ka ke ki ko ne se hai h hain tha the mein me main mai par pe ek aur and the a an of for to is in on please plz pls ji bhai sir madam abhi aaj kya kyaa how much what whats me my mera meri mere apna apne rs rupaye rupay rupees inr per wala wali wale naam name phone mobile no number gstin gst address pata ' +
    'bills invoice invoic invoices inv parchi raseed rasid delete delet dilit dileet dlt hatao hata hatado mitao mita mitado remove nikalo cancel radd udao uda edit edt modify modifai sudharo sudhar sudhaar theek thik correct galat print prnt chhapo chapo chhaapo printout ' +
    'last latest aakhri akhri pichla pichhla recent details detail kholo dekho dekhna nambar nmbr num opening purana purani pichla balance percent pratishat').split(/\s+/));
  /** "GT-0012" / "GT 12" / "gt0012" / "bill no 12" → spoken invoice reference (resolved later against the shop's bills) */
  function invoiceRef(raw, t) {
    const U = String(raw || '').toUpperCase();
    const old = U.match(/\b[A-Z]{1,3}\d{6}-[A-Z0-9]{4}\b/); if (old) return old[0];
    const c = PK.client() || {};
    const pre = String(c.invoice_prefix || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (pre) { const m = U.match(new RegExp(`\\b${pre}\\s*[-/]?\\s*(\\d{1,8})\\b`)); if (m) return `${pre}${m[1]}`; }
    const dash = U.match(/\b([A-Z]{1,6})\s*[-/]\s*(\d{1,8})\b/); if (dash && !/^(GST|RS|INR|NO)$/.test(dash[1])) return `${dash[1]}-${dash[2]}`;
    const no = String(t || '').match(/\b(?:bill|bil|invoice|inv|parchi)\s*(?:no|number|nambar|nmbr|num|#)?\.?\s*(\d{1,8})\b/); if (no) return no[1];
    return null;
  }
  A.invoiceRef = invoiceRef;

  A.route = (text) => {
    const raw = String(text || '');
    const t = P().toRoman(raw).toLowerCase().replace(/[“”"'?!,।|:]/g, ' ')
      .replace(/\b(ke|ka|ki|is|us)\s+(hisaab|hisab|hisaap)(\s+se)?\b/g, '$1')   // v42: "8 rupaye ke hisaab se" is a per-piece price, not a khata check
      .replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const has = (k) => KW[k].test(t);
    const nums = (t.replace(/\b[6-9]\d{9}\b/g, ' ').match(/\d+(?:\.\d+)?/g) || []).map(Number);
    const phone = (t.match(/(?:\+?91[\s-]?)?\b([6-9]\d{9})\b/) || [])[1];
    const gstin = (raw.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/) || [])[0];
    const inv = (raw.toUpperCase().match(/\b[A-Z]{1,3}\d{6}-[A-Z0-9]{4}\b/) || [])[0];
    const units = [];
    const rest = (src = t) => title(String(src).replace(/\s+/g, ' ').trim().split(' ').filter((w) => {
      if (!w || STOP.has(w) || /^\+?\d[\d.]*$/.test(w) || (gstin && w.toUpperCase() === gstin) || (inv && w.toUpperCase() === inv)) return false;
      if (P().unitOf(w)) { units.push(w); return false; }
      return true;
    }).join(' '));

    if (KW.help.test(t)) return { name: 'reply', args: { text: A.HELP } };
    const invRef = invoiceRef(raw, t);
    if (has('eway')) { const r = rest(); return { name: 'eway_bill', args: { invoice_no: invRef || inv, party_name: r || undefined, open_portal: has('portal') && !(invRef || inv) && !r } }; }
    // bills by number: "GT-0012 delete karo" · "bill 12 dikhao" · "GT0012 print" · "Ramesh ka last bill"
    const billVerb = has('del') || has('edit') || has('print');
    const saleLike = has('sale') && /\b(ko|ne)\b/.test(t) && !billVerb;          // "Ramesh ne bill GT-0012 ke 2000 diye" → payment parser
    if (!saleLike && (invRef || (has('bill') && (billVerb || has('latest') || /\b(dikhao|dikha|details|detail|kholo|dekho|batao|show)\b/.test(t)) && !has('add')))) {
      const who = invRef ? undefined : (rest() || undefined);
      const a = { invoice_no: invRef || undefined, party_name: who };
      if (has('del')) return { name: 'delete_invoice', args: a };
      if (has('edit') && !has('rate')) return { name: 'edit_invoice', args: a };
      return { name: 'show_invoice', args: { ...a, print: has('print') } };
    }
    if (has('staff')) return { name: 'add_staff', args: { staff_name: rest() } };
    if (has('sale') && /\b(ko|ne|se|from)\b/.test(t) && !has('add')) return null;           // "X ko ... diya" / "X ne ... jama" → bill / payment parser
    // "nayi party Sharma Traders 9876543210 purana udhaar 5000" → add_party with opening balance
    if (/\b(nayi|naya|nai|naee|new|add)\s+(party|parti|partee|customer|grahak)\b|\b(party|parti|customer|grahak)\s+(add|jodo|banao|banaiye|create)\b/.test(t)) {
      const tp = t.replace(/(?:\+?91[\s-]?)?\b[6-9]\d{9}\b/g, ' ');
      const ob = tp.match(/\b(?:opening|purana|purani|pichla|baaki|baki|udhaar|udhar|balance)\b\D{0,14}?(\d+(?:\.\d+)?)/);
      return { name: 'add_party', args: { name: rest(), phone, gstin, opening_balance: ob ? Number(ob[1]) : undefined } };
    }
    if (has('udhaar') && (has('add') || !/\bko\b.*\b\d/.test(t.replace(/\b(udhaar|udhar)\b.*$/, '')))) {
      if (has('add') && nums.length) return { name: 'add_udhaar', args: { party_name: rest(), amount: nums[0] } };
      if (!has('sale')) { const r = rest(); return { name: 'check_udhaar', args: r ? { party_name: r } : {} }; }
    }
    if (has('rate') && has('change') && nums.length && !/\bko\b/.test(t)) {
      return { name: 'update_item_rate', args: { item_name: rest(), [has('purchase') ? 'purchase_rate' : 'sale_rate']: nums[nums.length - 1] } };
    }
    if (has('item') && has('add') && !has('list')) {
      // "naya item tiles 50 box 450 rate 18% gst Main godown"
      let tt = t, gst;
      const gm = tt.match(/\b(0|5|12|18|28)\s*(?:%|percent|pratishat)\s*(?:gst)?|\bgst\s*(?:@|:)?\s*(0|5|12|18|28)\b|\b(0|5|12|18|28)\s*gst\b/);
      if (gm) { gst = Number(gm[1] ?? gm[2] ?? gm[3]); tt = tt.replace(gm[0], ' '); }
      const S = PK.state || {};
      const wh = (S.warehouses || []).slice().sort((x, y) => String(y.name).length - String(x.name).length).find((w) => w.name && tt.includes(String(w.name).toLowerCase()));
      if (wh) tt = tt.replace(String(wh.name).toLowerCase(), ' ');
      const ns = (tt.replace(/\b[6-9]\d{9}\b/g, ' ').match(/\d+(?:\.\d+)?/g) || []).map(Number);
      const name = rest(tt); const a = { item_name: name };
      if (units[0]) a.unit = units[0];
      if (gst !== undefined) a.gst_percent = gst;
      if (wh) a.warehouse_name = wh.name;
      const ri = tt.search(KW.rate);
      if (ns.length >= 2) { a.opening_stock = ns[0]; a.rate = ns[1]; } else if (ns.length === 1) { if (ri >= 0) a.rate = ns[0]; else a.opening_stock = ns[0]; }
      return { name: 'add_item', args: a };
    }
    if (has('godown')) {
      if (has('stock')) return { name: 'check_stock', args: { warehouse_name: rest() || undefined } };
      return has('add') && !has('list') ? { name: 'add_warehouse', args: { name: rest() } } : { name: 'list_warehouses', args: {} };
    }
    if (has('party')) {
      if (has('add') && !has('list')) return { name: 'add_party', args: { name: rest(), phone, gstin } };
      const r = rest(); return { name: 'list_parties', args: r ? { search: r } : {} };
    }
    if (has('stock') || (has('low') && has('item')) || (has('rate') && !nums.length)) {
      const r = rest(); return { name: 'check_stock', args: { item_name: r || undefined, low_only: has('low') && !r } };
    }
    return null;
  };

  /** v67: ₹0 path — commands the app can do exactly WITHOUT asking the AI (no tokens, no wait).
   *  Only clear, short, rule-based ones: bill by number / "last bill" (show · print · delete · edit), help,
   *  "X ka udhaar kitna hai", "cement ka stock", "kam stock", party / godown lists. Anything else → AI as before. */
  const DO_V = /\b(set|setup|sett|banao|bana|banado|banaiye|banana|add|create|naya|nayi|nai|new|jodo|jod|jodna|daalo|dalo|daal|kholo|khol|kholna|shuru|register|likho|likh|badlo|badal|change|update|rename|hatao|delete|mitao|karo|kardo|kar\s*do|kijiye|kariye)\b/;
  A.fastRoute = (text) => {
    const raw = String(text || '').trim();
    if (!raw || raw.length > 80) return null;
    const t = P().toRoman(raw).toLowerCase().replace(/[“”"'?!,।|:]/g, ' ').replace(/\s+/g, ' ').trim();
    const words = t.split(' ').filter(Boolean);
    if (words.length > 8) return null;
    if (KW.sale.test(t) && /\b(ko|ne)\b/.test(t)) return null;                 // a sale / payment sentence → AI
    if (/\b[6-9]\d{9}\b/.test(t)) return null;                                  // new party / phone → AI
    const r = A.route(raw);
    if (!r) return null;
    const a = r.args || {};
    switch (r.name) {
      case 'reply': return a.text === A.HELP ? r : null;                          // help
      case 'show_invoice': case 'delete_invoice': case 'edit_invoice':
        return a.invoice_no || (KW.latest.test(t) && KW.bill.test(t)) ? r : null;
      case 'check_udhaar': case 'check_stock': case 'list_parties': case 'list_warehouses':
        // v76: only a plain QUESTION is answered here — anything that makes / sets / changes ("Delhi mein ek warehouse set karo",
        // "stock add karo", "udhaar jodo", "naya godown") goes to the AI (before: it was read as "godown list" and charged)
        if (DO_V.test(t) || /\bek\s+(godown|godaam|godam|warehouse|party|parti|item|dukaan|shop)\b/.test(t)) return null;
        if (/[\u0900-\u097F]/.test(raw) && (a.party_name || a.item_name || a.search)) return null;   // Hindi-script names → AI spells them better
        return /\d/.test(t.replace(/\b[a-z]{1,4}-?\d+\b/g, '')) ? null : r;       // no numbers → a plain question
      default: return null;                                                      // add / change things → AI checks it
    }
  };

  A.HELP = `Main yeh sab kar sakta hoon — bolkar ya likhkar 👇
• Bill: "Ramesh ko 10 bori cement 380 ka diya" (cash / online / udhaar / "2000 diye baaki udhaar")
• Payment: "Ramesh ne 2000 jama kiye"
• Udhaar: "Ramesh ka udhaar kitna hai" · "sab ka udhaar" · "Ramesh ke khate mein 5000 udhaar jodo"
• Stock: "cement ka stock" · "kam stock dikhao" · "poora stock"
• Item: "naya item tiles 50 box 450 rate" · "cement ka rate 400 kar do"
• Godown: "naya godown Sadar banao" · "sab godown dikhao"
• Party: "nayi party Sharma Traders 9876543210" · "sab party dikhao"
• Staff: "naya staff Suresh banao" (User ID + password turant)
• E-Way: "Ramesh ke bill ka e-way bill banao" · "e-way portal kholo"
• Bill dhundo: "GT-0012 dikhao" · "bill 12 print karo" · "Ramesh ka last bill"
• Bill delete / modify: "GT-0012 delete karo" · "bill 12 edit karo" (confirm ke baad)
• Party + purana udhaar: "nayi party Sharma 9876543210 opening 5000"
• Har bill card par: 🗑 Delete kare · ✏️ Modify kare · 🖨 Print kare`;

  /* =====================================================================
     v8 · Natural Hinglish confirmations + payment / udhaar sentences
     ===================================================================== */
  const ROMAN = (t) => (PK.parser && PK.parser.toRoman ? PK.parser.toRoman(t) : String(t || '')).toLowerCase();
  const W = (list) => new Set(list.split(/\s+/));
  const YES = W('1 haan haa ha han hn haanji haaji hanji yes y yep yeah ya ok okay okk okey k theek thik thikk tik accha acha achha achchha chalega pakka bilkul done confirm confirmed sahi sure hmm hm save sev saev seve kar kardo karde karo kariye kijiye karein karen kare kren krdo oke okey okk ji haanji thik theek theekh bana banao banado banaiye banaye it this');   // v70: + Hindi-script forms (karen, oke, deejie)
  const NO = W('2 nahi nahin nai nahii nhi nahiin no nope cancel cancle kainsal kensal kancel mat rehne rahne rahane galat chhodo chodo choddo stop ruko radd');
  const FILL = W('ji bhai sir madam please plz pls abhi isko ise is ye yeh wo woh bill entry sab do de dijiye deejie deejiye dijie diya dena hai h ho hoga gaya jaldi bhi to toh bas ek wala wali ab chalo karna aap na');
  /** "haan save karo", "kar do", "theek hai", "ji haan" → 'yes' · "nahi", "mat karo", "rehne do", "galat hai" → 'no' · else null */
  A.yesNo = (text) => {
    const toks = ROMAN(text).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    if (!toks.length || toks.length > 7) return null;
    if (!toks.every((t) => YES.has(t) || NO.has(t) || FILL.has(t))) return null;
    if (toks.some((t) => NO.has(t))) return 'no';
    if (toks.some((t) => YES.has(t))) return 'yes';
    if (toks.length === 1 && toks[0] === 'na') return 'no';
    return null;
  };
  const NUM = '(\\d+(?:\\.\\d+)?)';
  const RS = '(?:\\s*(?:rs\\.?|rupaye|rupay|rupees|rupee|rupiya|rupaiye|rupaya|₹))?';
  const DUE_W = '(?:udhaar|udhar|udaar|udhari|udhaari|baaki|baki|baqi|bakaya|due)';
  const DUE1 = new RegExp(`(?:₹\\s*)?${NUM}${RS}\\s*(?:ka|ki|ke)?\\s*${DUE_W}\\b`);
  const DUE2 = new RegExp(`\\b${DUE_W}\\s*(?:hai|me|mein|mai|rakho|likho|likh|raha|rahe|rahega|h)?\\s*(?:do|dijiye)?\\s*(?:rs\\.?|₹)?\\s*${NUM}`);
  const FULL = [
    /\b(?:poora|pura|poore|pure|puri|poori|full|saara|sara|saare|sare|sab|purey)\b[^0-9]{0,14}\b(?:payment|paise|paisa|pese|paisay|rupees|rupaye|rupay|amount|bhugtan|paid|de diye|de diya|diye|diya|chuka|clear)\b/,
    /\bpayment\b[^0-9]{0,10}\b(?:poora|pura|full|ho gaya|ho gya|hogaya|mil gaya|mil gya|kar diya|kiya|done|clear|aa gaya)\b/,
    /\b(?:paise|paisa|pese|payment)\s+(?:mil gaye|mil gaya|mil gye|mile|aa gaye|aa gaya|de diye|de diya)\b/,
    /\b(?:cash|nakad|nakd|online|upi|gpay|phonepe|paytm)\s+(?:me\s+|mein\s+|se\s+)?(?:de diya|de diye|diya|diye|mil gaya|mila|mile|kiya|kar diya|aaya|aa gaya)\b/,
    /\bfull\s*paid\b|\bpaid\s+(?:hai|ho gaya|kar diya)\b|\bkoi udhaar nahi\b|\budhaar nahi\b/,
  ];
  /** "inhone 300 rupaye udhar kiye" → { due: 300 } · "poora payment ho gaya" → { full: true } · else null */
  A.payPhrase = (text) => {
    const t = ROMAN(text).replace(/,(?=\d{3})/g, '');
    const d = t.match(DUE1) || t.match(DUE2);
    if (d && !/\bkitna\b|\bkitne\b|\bkya\b/.test(t)) return { due: Number(d[1]), match: d[0] };
    for (const re of FULL) { const m = t.match(re); if (m) return { full: true, match: m[0] }; }
    return null;
  };

  /* ---------------- what the AI voice says for a card ---------------- */
  const SAY_PENDING = { add_party: 'Nayi party ki details tayaar hain', add_item: 'Naye item ki details tayaar hain', add_warehouse: 'Naya godown tayaar hai', add_udhaar: 'Udhaar entry tayaar hai',
    update_item_rate: 'Naya rate tayaar hai', add_staff: 'Staff login ki details tayaar hain' };
  const plain = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const rsSay = (v) => `${nf(Math.round(num(v) * 100) / 100)} rupaye`;
  A.speech = (m, env) => {
    const d = m.data || {}, S = env.S;
    if (d.err) return d.err;
    if (m.status === 'done' && d.name !== 'bill_card') return plain(d.result);
    if (m.status === 'cancelled') return 'Theek hai, cancel kar diya.';
    switch (d.name) {
      case 'check_stock': {
        const items = (d.ids || []).map((id) => S.items.find((i) => String(i.id) === id)).filter(Boolean);
        if (items.length === 1) return `${items[0].name} ka stock ${nf(items[0].stock)} ${items[0].unit || ''} hai.`;
        if (!items.length) return plain(d.title) || 'Koi item nahi mila.';
        return `${nf(items.length)} items. ${items.slice(0, 3).map((i) => `${i.name} ${nf(i.stock)} ${i.unit || ''}`).join(', ')}.`;
      }
      case 'check_udhaar': {
        if (d.pid) { const p = S.parties.find((x) => String(x.id) === d.pid); if (!p) return ''; const bal = num(p.udhaar_balance); return bal > 0 ? `${p.name} ka ${rsSay(bal)} udhaar baaki hai.` : `${p.name} ka koi udhaar baaki nahi hai.`; }
        if (d.args.party_name) return `${d.args.party_name} naam ki party nahi mili.`;
        const due = S.parties.filter((p) => num(p.udhaar_balance) > 0);
        return due.length ? `Kul ${rsSay(due.reduce((s, p) => s + num(p.udhaar_balance), 0))} udhaar, ${nf(due.length)} parties se lena hai.` : 'Kisi ka udhaar baaki nahi hai.';
      }
      case 'show_invoice': case 'delete_invoice': case 'edit_invoice': {
        if (!d.g) return d.note || 'Kaunsa bill? Bill number boliye.';
        const g = d.g, r0 = g.rows[0] || {}, paid = PK.payState ? PK.payState(g).paid : num(r0.paid_amount), due = Math.max(0, r2(g.total - paid));
        const base = `Bill ${g.invoice_no}: ${g.party_name}, kul ${rsSay(g.total)}${due > 0 ? `, ${rsSay(due)} baaki` : ', poora paid'}.`;
        return d.name === 'delete_invoice' ? `${base} Delete karne ke liye confirm kariye.` : base;
      }
      case 'bill_card': return d.gone ? '' : `Bill ${d.bill.invoice_no} ban gaya. Kul ${rsSay(d.bill.total)}.`;
      case 'list_parties': return 'Parties ki list yeh rahi.';
      case 'list_warehouses': return `${nf(S.warehouses.length)} godown hain.`;
      default: return m.status === 'pending' ? `${SAY_PENDING[d.name] || 'Details tayaar hain'}. Check karke haan boliye.` : '';
    }
  };

  PK.botActions = A;
})(window.PK);
