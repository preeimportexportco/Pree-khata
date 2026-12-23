/* =====================================================================
   Pree Khata — theme.js  (loaded first, also on the login screen)
   Applies the global appearance saved by the Super Admin in app_settings.appearance:
     { theme: 'ocean' | … | 'custom', custom: {primary,bg,sidebar,card,text},
       font: { type:'preset'|'google'|'upload', family, url?, data?, format? }, css: '…' }
   Everything is CSS variables, so every module/theme works without code changes.
   ===================================================================== */
window.PK = window.PK || {};
(function (PK) {
  'use strict';

  const THEMES = {
    ocean:    { name: 'Ocean Blue',         primary: '#2563eb', primaryDark: '#1d4ed8', primaryLight: '#60a5fa', bg: '#f4f6fb', sidebar: '#ffffff', card: '#ffffff', text: '#0f172a' },
    emerald:  { name: 'Emerald Vyapar',     primary: '#059669', primaryDark: '#047857', primaryLight: '#34d399', bg: '#f2f9f5', sidebar: '#ffffff', card: '#ffffff', text: '#06281b' },
    indigo:   { name: 'Royal Indigo',       primary: '#4f46e5', primaryDark: '#4338ca', primaryLight: '#a5b4fc', bg: '#f5f3ff', sidebar: '#fbfaff', card: '#ffffff', text: '#1e1b4b' },
    midnight: { name: 'Midnight Dark Pro',  primary: '#3b82f6', primaryDark: '#2563eb', primaryLight: '#93c5fd', bg: '#0b1120', sidebar: '#0f172a', card: '#131c31', text: '#e2e8f0' },
    gold:     { name: 'Charcoal Gold',      primary: '#d4a017', primaryDark: '#b8860b', primaryLight: '#f3d36b', bg: '#121212', sidebar: '#181818', card: '#1f1f1f', text: '#f2ede3' },
    teal:     { name: 'Teal Mint',          primary: '#0d9488', primaryDark: '#0f766e', primaryLight: '#5eead4', bg: '#f0fbf9', sidebar: '#ffffff', card: '#ffffff', text: '#082f2c' },
    amber:    { name: 'Warm Amber',         primary: '#d97706', primaryDark: '#b45309', primaryLight: '#fbbf24', bg: '#fffaf1', sidebar: '#ffffff', card: '#ffffff', text: '#2a1a06' },
    crimson:  { name: 'Crimson Enterprise', primary: '#b91c1c', primaryDark: '#991b1b', primaryLight: '#f87171', bg: '#f5f6f8', sidebar: '#ffffff', card: '#ffffff', text: '#1f2937' },
  };
  const FONTS = {
    'Plus Jakarta Sans': 'Plus+Jakarta+Sans:wght@400;500;600;700;800',
    Inter: 'Inter:wght@400;500;600;700;800',
    Poppins: 'Poppins:wght@400;500;600;700;800',
    Roboto: 'Roboto:wght@400;500;700;900',
    'Noto Sans': 'Noto+Sans:wght@400;500;600;700;800',
  };
  const DEFAULT = { theme: 'ocean', custom: null, font: { type: 'preset', family: 'Plus Jakarta Sans' }, css: '' };

  /* ---------- colour maths ---------- */
  const HEX = /^#([0-9a-f]{6})$/i;
  const okHex = (h) => HEX.test(String(h || ''));
  const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const A = rgb(a), B = rgb(b); return hex(A.map((v, i) => v + (B[i] - v) * t)); };
  const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const trip = (h) => rgb(h).join(' ');

  /** Full palette from 5 base colours (presets fill primaryDark/Light themselves). */
  function palette(t) {
    const p = { ...t };
    p.primaryDark = okHex(p.primaryDark) ? p.primaryDark : mix(p.primary, '#000000', 0.18);
    p.primaryLight = okHex(p.primaryLight) ? p.primaryLight : mix(p.primary, '#ffffff', 0.4);
    p.dark = lum(p.bg) < 0.18;
    p.muted = mix(p.text, p.bg, p.dark ? 0.42 : 0.45);
    // v11.2: grey hint text must stay readable (WCAG 4.5:1 on cards and page) — darken only if a theme makes it too light
    for (let t = p.dark ? 0.42 : 0.45; t > 0 && (contrast(p.muted, p.card) < 4.6 || contrast(p.muted, p.bg) < 4.6);) { t = Math.max(0, t - 0.03); p.muted = mix(p.text, p.bg, t); }
    p.border = mix(p.text, p.card, p.dark ? 0.84 : 0.88);
    p.surface = mix(p.text, p.card, p.dark ? 0.93 : 0.955);
    p.bubble = mix(p.primary, p.card, 0.82);
    p.onPrimary = contrast('#ffffff', p.primary) >= 3 ? '#ffffff' : '#111111';
    return p;
  }

  /* v11.2: Hindi font (Mukta) — added from here so it never blocks the first paint */
  function mukta() {
    if (document.getElementById('pk-mukta')) return;
    const l = document.createElement('link'); l.id = 'pk-mukta'; l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Mukta:wght@400;500;600;700&display=swap';
    document.head.appendChild(l);
  }
  function setLink(id, href) {
    let el = document.getElementById(id);
    if (!href) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('link'); el.id = id; el.rel = 'stylesheet'; document.head.appendChild(el); }
    if (el.href !== href) el.href = href;
  }
  function setStyle(id, css) {
    let el = document.getElementById(id);
    if (!css) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('style'); el.id = id; document.head.appendChild(el); }
    el.textContent = css;
  }
  const safeFamily = (f) => String(f || '').replace(/[^\w \-]/g, '').trim().slice(0, 60);
  const safeCss = (c) => String(c || '').replace(/<\/?style/gi, '').slice(0, 60000);

  function normalize(a) {
    a = a && typeof a === 'object' ? a : {};
    const out = { ...DEFAULT, ...a };
    if (out.theme !== 'custom' && !THEMES[out.theme]) out.theme = 'ocean';
    if (out.theme === 'custom') {
      const c = out.custom || {};
      if (!['primary', 'bg', 'sidebar', 'card', 'text'].every((k) => okHex(c[k]))) out.theme = 'ocean';
    }
    out.font = { ...DEFAULT.font, ...(a.font || {}) };
    return out;
  }

  /** Apply an appearance object to the whole page. */
  function apply(a, { cache = true } = {}) {
    a = normalize(a);
    const base = a.theme === 'custom' ? a.custom : THEMES[a.theme];
    const p = palette(base);
    const r = document.documentElement.style;
    r.setProperty('--pk-primary', trip(p.primary));
    r.setProperty('--pk-primary-dark', trip(p.primaryDark));
    r.setProperty('--pk-primary-light', trip(p.primaryLight));
    r.setProperty('--pk-bubble', trip(p.bubble));
    r.setProperty('--pk-text', trip(p.text));
    r.setProperty('--pk-on-primary', p.onPrimary);
    r.setProperty('--pk-bg', p.bg);
    r.setProperty('--pk-sidebar', p.sidebar);
    r.setProperty('--pk-card', p.card);
    r.setProperty('--pk-muted', p.muted);
    r.setProperty('--pk-border', p.border);
    r.setProperty('--pk-surface', p.surface);
    document.documentElement.toggleAttribute('data-pk-dark', p.dark);
    document.documentElement.style.colorScheme = p.dark ? 'dark' : 'light';

    // font
    const f = a.font;
    let family = 'Plus Jakarta Sans';
    setStyle('pk-font-face', '');
    if (f.type === 'preset' && FONTS[f.family]) { family = f.family; setLink('pk-font-link', `https://fonts.googleapis.com/css2?family=${FONTS[f.family]}&display=swap`); }
    else if (f.type === 'google' && /^https:\/\/fonts\.googleapis\.com\/css2?\?/i.test(f.url || '') && safeFamily(f.family)) { family = safeFamily(f.family); setLink('pk-font-link', f.url); }
    else if (f.type === 'upload' && /^data:(font\/|application\/(font|x-font|octet-stream|vnd\.ms-fontobject))/i.test(f.data || '') && safeFamily(f.family)) {
      family = safeFamily(f.family);
      setLink('pk-font-link', '');
      setStyle('pk-font-face', `@font-face{font-family:'${family}';src:url(${f.data}) format('${({ ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' })[f.format] || 'woff2'}');font-display:swap;font-weight:100 900;}`);
    } else setLink('pk-font-link', `https://fonts.googleapis.com/css2?family=${FONTS['Plus Jakarta Sans']}&display=swap`);
    r.setProperty('--pk-font', `'${family}', Mukta, system-ui, sans-serif`);

    setStyle('pk-custom-css', safeCss(a.css));
    if (cache) { try { localStorage.setItem('pk.appearance', JSON.stringify({ ...a, font: f.type === 'upload' ? { ...f, data: f.data && f.data.length < 400000 ? f.data : undefined } : f })); } catch (e) {} }
    PK.theme.current = a;
    return a;
  }

  PK.theme = { THEMES, FONTS, DEFAULT, apply, normalize, palette, okHex, current: DEFAULT };
  // instant apply from cache (no colour flash on reload); the real settings load right after
  try { const c = JSON.parse(localStorage.getItem('pk.appearance') || 'null'); apply(c || DEFAULT, { cache: false }); } catch (e) { apply(DEFAULT, { cache: false }); }
  mukta();
})(window.PK);
