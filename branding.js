/* =====================================================================
   Pree Khata — branding.js  (v8)
   • Master brand logo "Pree · Bolta Sunta Khata" (brand/ folder) — used when the
     Super Admin has not uploaded another one ("Change my logo / name").
     Shown in the sidebar corner (every Admin / Client / Staff page), the mobile
     header and the login page.
   • Clients have NO logo: a monogram badge (first letters, e.g. "GT") in the theme colour.
   • Subscription plans (Essential / Elite / Exclusive) — read from app_settings.plans.
   Loaded right after config.js; config.js is not changed.
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc, num, r2 } = PK.u;
  PK.BRAND_LOGO = 'brand/pree-bolta-sunta-khata-450.webp';   // v11.2: 450×152 (13 KB) — sharp up to 3× on phones; full 900 px original kept
  const PNG = 'brand/pree-bolta-sunta-khata.png';
  const okUrl = (u) => !!u && /^(https:\/\/|data:image\/)/.test(u);

  /* v9 security: no inline "onerror" attributes (blocked by the Content-Security-Policy) — one listener instead */
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.dataset.pkFallback && !img.dataset.pkFell) { img.dataset.pkFell = '1'; img.src = img.dataset.pkFallback; }
  }, true);

  /** The master logo (uploaded one if set, else the official one). */
  PK.brandLogoSrc = () => { const b = PK.state.brand || {}; return okUrl(b.logo_url) ? b.logo_url : PK.BRAND_LOGO; };
  PK.brandLogoHTML = ({ height = 44, maxWidth = 200, frame = false, cls = '' } = {}) => {
    const src = PK.brandLogoSrc(), mine = src === PK.BRAND_LOGO;
    return `<span class="inline-flex items-center justify-center ${frame ? 'bg-white rounded-2xl border border-slate-200 p-1.5' : ''} ${cls}" style="max-width:${maxWidth}px"><img src="${esc(src)}" ${mine ? `data-pk-fallback="${PNG}" width="${Math.round(height * 450 / 152)}" height="${height}" fetchpriority="high"` : `width="${Math.round(height * 2.95)}" height="${height}"`} alt="${esc((PK.state.brand && PK.state.brand.brand_name) || 'Pree Bolta Sunta Khata')}" style="height:${height}px;max-width:100%;width:auto;object-fit:contain" class="${frame ? 'rounded-xl' : 'rounded-lg'}"></span>`;
  };

  /* ---------- Monogram badge (replaces client logos everywhere) ---------- */
  const initials = (name) => String(name || '').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || 'PK';
  PK.logoHTML = (c, size = 40) => {
    const t = esc(String((c && c.monogram) || initials(c && c.business_name)).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'PK');
    const fs = t.length >= 3 ? size * 0.34 : size * 0.42;
    return `<div class="rounded-xl bg-wa text-white grid place-items-center font-head font-extrabold tracking-wide flex-none shadow-sm" style="width:${size}px;height:${size}px;font-size:${fs}px" aria-label="${esc((c && c.business_name) || '')}">${t}</div>`;
  };

  /* ---------- Plans ---------- */
  const DEFAULT_PLANS = [
    { id: 'essential', name: 'Essential', tagline: 'For everyday users who need basic benefits.', min_users: 1, max_users: 5, price: 149, gst: 18, features: ['Core Features', 'Reliable Access', 'Great Value'], tone: 'blue' },
    { id: 'elite', name: 'Elite', tagline: 'For users who want more features and privileges.', min_users: 6, max_users: 10, price: 129, gst: 18, features: ['All Essential Benefits', 'Advanced Features', 'Priority Support'], tone: 'gold' },
    { id: 'exclusive', name: 'Exclusive', tagline: 'For premium users who expect the best experience.', min_users: 11, max_users: null, price: 111, gst: 18, features: ['All Elite Benefits', 'Premium Features', 'Dedicated Support'], tone: 'purple' },
  ];
  const TONES = {
    blue: { bg: 'linear-gradient(135deg,#0b1d4d,#1e40af 55%,#2563eb)', ring: '#60a5fa', tick: '#3b82f6', icon: '<svg viewBox="0 0 64 64" width="40" height="40"><path d="M14 22 22 12h20l8 10-18 26z" fill="#93c5fd" stroke="#dbeafe" stroke-width="2"/><path d="M14 22h36M22 12l10 36 10-36M26 22l6-10 6 10" stroke="#1d4ed8" stroke-width="1.5" fill="none"/></svg>' },
    gold: { bg: 'linear-gradient(135deg,#3a2600,#92400e 50%,#d97706)', ring: '#fcd34d', tick: '#f59e0b', icon: '<svg viewBox="0 0 64 64" width="40" height="40"><path d="m32 6 7.6 16 17.4 2.2-12.8 12 3.3 17.3L32 45l-15.5 8.5 3.3-17.3L7 24.2 24.4 22z" fill="#fcd34d" stroke="#fef3c7" stroke-width="2"/></svg>' },
    purple: { bg: 'linear-gradient(135deg,#1e0b3a,#5b21b6 55%,#7c3aed)', ring: '#c4b5fd', tick: '#8b5cf6', icon: '<svg viewBox="0 0 64 64" width="40" height="40"><path d="m32 14 5 10.5 11.5 1.5-8.4 7.9 2.2 11.4L32 39.7l-10.3 5.6 2.2-11.4-8.4-7.9L27 24.5z" fill="#fcd34d"/><path d="M12 22c-4 10 0 22 10 28M52 22c4 10 0 22-10 28" stroke="#fcd34d" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M10 30l-4-2M10 38l-4 0M14 45l-4 2M54 30l4-2M54 38h4M50 45l4 2" stroke="#fcd34d" stroke-width="3" stroke-linecap="round"/></svg>' },
  };
  const PALE = { blue: { bg: '#eaf2ff', border: '#93c5fd', text: '#1e3a8a' }, gold: { bg: '#fff6e0', border: '#fcd34d', text: '#78350f' }, purple: { bg: '#f3ecff', border: '#c4b5fd', text: '#4c1d95' } };
  PK.plans = {
    initials,
    list: () => { const p = PK.state.plans; return Array.isArray(p) && p.length ? p : DEFAULT_PLANS; },
    defaults: () => JSON.parse(JSON.stringify(DEFAULT_PLANS)),
    /** plan by id, or by user count when no id */
    pick(users, id) {
      const L = PK.plans.list();
      if (id) { const p = L.find((x) => x.id === id); if (p) return p; }
      const n = Math.max(1, num(users));
      return L.find((p) => n >= num(p.min_users || 1) && (p.max_users === null || p.max_users === undefined || p.max_users === '' || n <= num(p.max_users))) || L[L.length - 1];
    },
    /** monthly amount for a client with N users */
    quote(c, users) {
      const p = PK.plans.pick(users, c && c.plan_tier);
      if (!p) return null;
      const u = Math.max(1, num(users)), base = r2(u * num(p.price)), gst = r2(base * num(p.gst) / 100);
      return { plan: p, users: u, base, gst, total: r2(base + gst) };
    },
    /** AI fee per message incl. GST */
    aiFee: (c) => { const p = PK.plans.aiParts(c); return Math.round(p.total * 1000) / 1000; },
    /** v11: one AI message = Gemini charge + service charge + GST (what the CLIENT pays) */
    aiParts(c) {
      const has = (v) => v !== undefined && v !== null && v !== '';
      // v16: the Gemini part is the real token cost of each call — here the recent average (Super Admin AI Fee report) is used as an estimate
      const v14 = !!c && c.ai_charge_chat !== undefined;
      if (c && c.ai_price_mode === 'fixed') {     // v50: fixed ₹ per command (+GST) — the real AI cost never matters to the client
        const gst = has(c.ai_gst) ? num(c.ai_gst) : 18, service = c.ai_charge_chat === false ? 0 : has(c.ai_rate_cmd) ? num(c.ai_rate_cmd) : 0.35;
        const voice = c.ai_charge_voice === false ? 0 : has(c.ai_rate_voice) ? num(c.ai_rate_voice) : 0.35;
        return { gemini: 0, service, voice, gst, pre: service, gstAmt: service * gst / 100, total: service * (1 + gst / 100), voiceTotal: voice * (1 + gst / 100), geminiOwn: false, tokens: false, fixed: true };
      }
      const gemini = v14 ? (c.ai_token_on !== false ? num(PK.state.aiTokenAvg ?? 0.5) : 0) : c && has(c.ai_gemini_rate) ? num(c.ai_gemini_rate) : num((PK.state.aiCharge || {}).gemini);
      const service = v14 && c.ai_service_on === false ? 0 : c && has(c.ai_rate) ? num(c.ai_rate) : 0.10, gst = c && has(c.ai_gst) ? num(c.ai_gst) : 18;
      if (v14 && c.ai_charge_chat === false) return { gemini: 0, service: 0, gst, pre: 0, gstAmt: 0, total: 0, geminiOwn: false, tokens: true };
      const pre = gemini + service;
      return { gemini, service, gst, pre, gstAmt: pre * gst / 100, total: pre * (1 + gst / 100), geminiOwn: !!(c && has(c.ai_gemini_rate)), tokens: v14 };
    },
    /** v8 login page: small card (colour header + icon + name, pale body with price + top points) — 3 fit in one row */
    miniCardHTML(p) {
      const t = TONES[p.tone] || TONES.blue, pale = PALE[p.tone] || PALE.blue;
      const feats = (p.features || []).slice(0, 3);
      return `<span class="block h-full rounded-xl overflow-hidden text-left border transition hover:-translate-y-0.5 hover:shadow-md" style="border-color:${pale.border};background:${pale.bg}">
        <span class="block px-1.5 pt-1.5 pb-1.5 text-center text-white" style="background:${t.bg}">
          <span class="flex justify-center [&>svg]:w-5 [&>svg]:h-5 sm:[&>svg]:w-6 sm:[&>svg]:h-6" aria-hidden="true">${t.icon}</span>
          <span class="block font-head font-extrabold text-[13px] sm:text-sm leading-tight mt-0.5 truncate">${esc(p.name)}</span>
          <span class="block mx-auto mt-1 h-[2px] w-1/2 rounded-full" style="background:${t.ring}"></span></span>
        <span class="block px-1.5 py-1.5 sm:px-2" style="color:${pale.text}">
          <span class="block font-head font-extrabold text-sm sm:text-base leading-none">₹${esc(num(p.price))}<span class="text-[9px] sm:text-[10px] font-semibold opacity-80">/user/mo</span></span>
          <span class="block text-[9px] sm:text-[10px] opacity-75 mt-0.5">+${esc(num(p.gst))}% GST</span>
          <span class="pk-feats mt-1 space-y-0.5 block">${feats.map((f, i) => `<span class="${i > 1 ? 'hidden sm:flex' : 'flex'} items-start gap-1 text-[9.5px] sm:text-[10.5px] leading-tight"><span class="w-3 h-3 rounded-full grid place-items-center flex-none mt-px" style="background:${t.tick}"><svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4"><path d="m5 12 5 5 9-10"/></svg></span><span class="min-w-0 line-clamp-2">${esc(f)}</span></span>`).join('')}</span>
        </span></span>`;
    },
    cardHTML(p, compact = false, highlight = false) {
      const t = TONES[p.tone] || TONES.blue;
      const slab = p.max_users === null || p.max_users === undefined || p.max_users === '' ? `${num(p.min_users)}+ users` : num(p.min_users) <= 1 ? `≤ ${num(p.max_users)} users` : `${num(p.min_users)}–${num(p.max_users)} users`;
      return `<div class="rounded-2xl text-white p-4 relative overflow-hidden ${highlight ? 'ring-4' : 'ring-1'}" style="background:${t.bg};--tw-ring-color:${t.ring};box-shadow:0 0 0 1px ${t.ring}55, 0 8px 24px -10px ${t.ring}">
        <div class="flex items-start gap-3"><div class="flex-none drop-shadow">${t.icon}</div>
          <div class="min-w-0"><div class="font-head font-extrabold ${compact ? 'text-xl' : 'text-2xl'} leading-tight">${esc(p.name)}</div><div class="text-xs opacity-80">${esc(p.tagline || '')}</div></div></div>
        <div class="mt-3 font-head font-extrabold ${compact ? 'text-2xl' : 'text-3xl'}">₹${esc(num(p.price))}<span class="text-sm font-semibold opacity-80"> / user / month</span></div>
        <div class="text-xs opacity-80">+ ${esc(num(p.gst))}% GST · ${esc(slab)}</div>
        <ul class="mt-2 space-y-1 text-sm">${(p.features || []).map((f) => `<li class="flex items-center gap-2"><span class="w-5 h-5 rounded-full grid place-items-center flex-none" style="background:${t.tick}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3"><path d="m5 12 5 5 9-10"/></svg></span>${esc(f)}</li>`).join('')}</ul>
      </div>`;
    },
  };

  /* ---------- Brand settings now also load the plans + Customer Support card (same single query) ----------
     v7 speed: boot and login both asked for this row → now read once and re-used for 30 s
     (any change to app_settings, e.g. by the Super Admin, clears it: see perf.js). */
  let brandAt = 0, brandP = null;
  PK.brandDirty = () => { brandAt = 0; };
  PK.loadBrand = async (force = false) => {
    if (!force && brandP && Date.now() - brandAt < 30000) return brandP;
    brandAt = Date.now();
    brandP = (async () => {
      try {
        const { data } = await PK.sb.from('app_settings').select('*').eq('id', 1).maybeSingle();
        if (data) {
          PK.state.brand = { brand_name: data.brand_name, logo_url: data.logo_url };
          try { if (okUrl(data.logo_url) && String(data.logo_url).length < 400000) localStorage.setItem('pk.brand.logo', data.logo_url); else localStorage.removeItem('pk.brand.logo'); } catch (e) {}   // v18: first screen shows the right logo at once
          PK.state.appearance = data.appearance || {};
          if (Array.isArray(data.plans)) PK.state.plans = data.plans;
          PK.state.showPlansLogin = !!data.show_plans_login;     // toggle: plans on the Sign-In page
          PK.state.supportCard = {                                // v7: Customer Support card
            enabled: !!data.support_enabled, onLogin: data.support_on_login !== false,
            whatsapp: data.support_whatsapp || '', phone: data.support_phone || '', email: data.support_email || '', quote: data.support_quote || '',
          };
          PK.state.aiCharge = { gemini: num(data.ai_gemini_rate), v11: data.ai_gemini_rate !== undefined };   // v11 default Gemini charge / AI message
          PK.state.speak = {                                      // v8: AI Speaking (voice replies)
            enabled: !!data.speak_enabled, rate: data.speak_rate ?? 0.05, gst: data.speak_gst ?? 18, greeting: data.speak_greeting || '', voice: data.speak_voice || 'device', premiumRate: data.speak_premium_rate ?? 0.10, v25: data.speak_voice !== undefined, chargeRepeat: data.speak_charge_repeat !== false, v71: data.speak_charge_repeat !== undefined,
          };
          if (PK.theme) PK.theme.apply(data.appearance || {});
          PK.emit('brand:loaded');
        }
      } catch (e) { brandAt = 0; /* keep default brand */ }
    })();
    return brandP;
  };

  /* ---------- Sidebar corner + mobile header: master logo on every page ---------- */
  PK.on('chrome:rendered', () => {
    const bl = document.getElementById('brand-logo');
    if (bl) bl.innerHTML = PK.brandLogoHTML({ height: 46, maxWidth: 210 });
    const bn = document.getElementById('brand-name');
    if (bn) bn.parentElement.classList.add('sr-only');          // the logo already says "Bolta Sunta Khata"
    const mob = document.getElementById('mobile-brand');
    if (mob) mob.innerHTML = PK.brandLogoHTML({ height: 34, maxWidth: 120 });
  });
})(window.PK);
