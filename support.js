/* =====================================================================
   Pree Khata — support.js  (v8) · Customer Support card
   • Header button (headset) + menu item for clients, staff and the Super Admin
   • Optional link on the Sign-In page
   • Card: warm quote on top + tappable WhatsApp (wa.me) · Call (tel:) · Email (mailto:)
   • Everything (numbers, email, quote, ON/OFF, Sign-In page) is edited by the Super Admin
     in Super Admin Panel → "Customer Support card" and saved in Supabase (app_settings)
   ===================================================================== */
(function (PK) {
  'use strict';
  const { esc } = PK.u;
  const SP = (PK.support = {});
  SP.DEFAULT_QUOTE = 'Aapka business, hamari zimmedari — har sawaal ka jawaab bas ek message door hai. 🙏';
  const digits = (v) => String(v || '').replace(/\D/g, '');
  /** WhatsApp number for wa.me (country code + number, no +) — 10-digit Indian mobiles get 91 */
  SP.waNumber = (v) => {
    let d = digits(v);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    if (d.length === 10) return /^[6-9]/.test(d) ? `91${d}` : null;
    if (d.length === 12 && d.startsWith('91')) return /^91[6-9]/.test(d) ? d : null;
    return d.length >= 11 && d.length <= 15 && /^\s*\+/.test(String(v)) ? d : null;
  };
  const telHref = (v) => { const d = digits(v); if (!d) return ''; return d.length === 10 ? `+91${d}` : /^\s*\+/.test(String(v)) ? `+${d}` : d.length === 12 && d.startsWith('91') ? `+${d}` : d; };
  const pretty = (v) => { const d = digits(v); return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : d.length === 12 && d.startsWith('91') ? `+91 ${d.slice(2, 7)} ${d.slice(7)}` : String(v || '').trim(); };
  const cfg = () => PK.state.supportCard || {};
  const hasAny = (c) => !!(c.whatsapp || c.phone || c.email);
  SP.visible = (where = 'portal') => { const c = cfg(); return !!c.enabled && hasAny(c) && (where !== 'login' || c.onLogin !== false); };

  const IC = {
    head: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2zM3 15a2 2 0 0 0 2 2h1v-6H5a2 2 0 0 0-2 2z"/><path d="M18 17v1a3 3 0 0 1-3 3h-3"/></svg>',
    wa: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z"/></svg>',
    call: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
    mail: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>',
  };

  /** The card (also used as the live preview in the Super Admin editor). */
  SP.cardHTML = (c = cfg()) => {
    const brand = (PK.state.brand && PK.state.brand.brand_name) || 'Pree Bolta Sunta Khata';
    const p = PK.state.profile, shop = PK.client && PK.client();
    const hello = `Namaste! Mujhe ${brand} mein madad chahiye.${shop ? `\nShop: ${shop.business_name}` : ''}${p && p.login_id ? `\nUser ID: ${p.login_id}` : ''}\n\n`;
    const wa = SP.waNumber(c.whatsapp), tel = telHref(c.phone);
    const row = (href, ext, tone, icon, label, value) => `<a href="${esc(href)}" ${ext ? 'target="_blank" rel="noopener"' : ''} class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 hover:shadow-md transition min-h-[60px]">
        <span class="w-11 h-11 rounded-full grid place-items-center flex-none ${tone}">${icon}</span>
        <span class="min-w-0 flex-1"><span class="block text-xs font-semibold text-slate-500">${label}</span><span class="block font-bold text-[15px] break-all">${esc(value)}</span></span>
        <span class="text-slate-400 text-xl flex-none" aria-hidden="true">›</span></a>`;
    const rows = [
      wa ? row(`https://wa.me/${wa}?text=${encodeURIComponent(hello)}`, true, 'bg-emerald-500 text-white', IC.wa, 'WhatsApp par likhiye', pretty(c.whatsapp)) : '',
      tel ? row(`tel:${tel}`, false, 'bg-wa text-white', IC.call, 'Call kariye', pretty(c.phone)) : '',
      c.email ? row(`mailto:${String(c.email).trim()}?subject=${encodeURIComponent(`${brand} — Support`)}&body=${encodeURIComponent(hello)}`, false, 'bg-amber-500 text-white', IC.mail, 'Email bhejiye', String(c.email).trim()) : '',
    ].filter(Boolean);
    return `<div class="hero px-5 py-6 text-center relative overflow-hidden">
        <div class="absolute -right-8 -top-10 w-32 h-32 rounded-full bg-white/10"></div><div class="absolute -left-10 -bottom-12 w-36 h-36 rounded-full bg-white/10"></div>
        <div class="relative w-14 h-14 mx-auto rounded-2xl bg-white/20 grid place-items-center">${IC.head}</div>
        <blockquote class="relative mt-3 font-head text-lg sm:text-xl font-bold leading-snug">“${esc(c.quote || SP.DEFAULT_QUOTE)}”</blockquote>
        <p class="relative text-sm opacity-90 mt-1">${esc(brand)} · Customer Support</p>
      </div>
      <div class="p-4 space-y-2.5 bg-slate-50">${rows.join('') || '<p class="text-sm text-slate-500 text-center py-3">Support details abhi set nahi hain.</p>'}
        <p class="text-[11px] text-slate-500 text-center pt-1">Bill number ya screenshot saath bhejenge to madad jaldi hogi.</p></div>`;
  };

  SP.open = () => {
    const m = PK.modal({ title: 'Customer Support', body: `<div class="-m-5 rounded-b-2xl overflow-hidden">${SP.cardHTML()}</div>` });
    return m;
  };

  /* ---------- Header button + menu item (portal) ---------- */
  function mountPortal() {
    const show = SP.visible('portal') && !!PK.state.profile;
    let hb = document.getElementById('support-btn');
    const bell = document.getElementById('bell-btn');
    if (!hb && bell && bell.parentElement && bell.parentElement.parentElement) {
      hb = document.createElement('button');
      hb.id = 'support-btn'; hb.type = 'button';
      hb.className = 'hidden w-11 h-11 grid place-items-center rounded-xl hover:bg-slate-100 text-wa';
      hb.setAttribute('aria-label', 'Customer Support'); hb.title = 'Customer Support';
      hb.innerHTML = IC.head.replace('width="26" height="26"', 'width="21" height="21"');
      hb.onclick = SP.open;
      bell.parentElement.parentElement.insertBefore(hb, bell.parentElement);
    }
    if (hb) hb.classList.toggle('hidden', !show);
    const nav = document.querySelector('#sidebar nav');
    let ni = document.getElementById('support-nav');
    if (!ni && nav) {
      ni = document.createElement('button');
      ni.id = 'support-nav'; ni.type = 'button'; ni.className = 'nav-item hidden mt-2';
      ni.innerHTML = `${IC.head.replace('width="26" height="26"', 'width="20" height="20"')}Customer Support`;
      ni.onclick = () => { PK.emit('nav:click'); SP.open(); };
      nav.appendChild(ni);
    }
    if (ni) ni.classList.toggle('hidden', !show);
  }
  PK.on('chrome:rendered', mountPortal);
  PK.on('brand:loaded', mountPortal);

  /* ---------- Sign-In page link (called by auth.js) ---------- */
  SP.mountLogin = (scr) => {
    const slot = scr.querySelector('#login-support');
    if (!slot) return;
    if (!SP.visible('login')) { slot.innerHTML = ''; slot.classList.add('hidden'); return; }
    slot.classList.remove('hidden');
    slot.innerHTML = `<div class="flex items-center gap-3"><span class="h-px flex-1 bg-blue-200"></span>
      <button type="button" data-support-login class="inline-flex items-center gap-1.5 font-head text-sm sm:text-base font-bold text-ink hover:text-wa-dark min-h-[36px] px-1">${IC.head.replace('width="26" height="26"', 'width="17" height="17"')}Customer Support</button>
      <span class="h-px flex-1 bg-blue-200"></span></div>`;
    slot.querySelector('button').onclick = SP.open;
  };
})(window.PK);
