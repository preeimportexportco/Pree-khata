/* =====================================================================
   Pree Khata — parser.js
   Natural Hindi / Hinglish / English bill understanding (offline, instant).
     "aaj humne ramesh ko 10 carton c8i ev engine 10000 rupay ke diye"
     "रमेश को दस बोरी सीमेंट 380 का दिया"     "sold 5 boxes led bulb to rakesh for 2500 total"
     "ramesh ne 2000 jama kiye"  (payment)
   Output (also produced from the AI endpoint via fromStructured):
   { intent:'sale'|'payment'|'unknown', raw, roman, cash, credit,
     party:{ spoken, match, score, candidates:[{party,score}] },
     lines:[{ spoken, item, score, candidates:[{item,score}], qty, unit, amount, amountKind, kindStrong }],
     amount }   // payment amount
   ===================================================================== */
(function (root) {
  'use strict';
  const P = {};

  /* ---------- 1. Devanagari → Roman ---------- */
  const DEV_WORD = {
    'एक': 'ek', 'दो': 'do', 'तीन': 'teen', 'चार': 'char', 'पांच': 'paanch', 'पाँच': 'paanch', 'छह': 'chhe', 'छः': 'chhe', 'सात': 'saat', 'आठ': 'aath', 'नौ': 'nau', 'दस': 'das',
    'ग्यारह': 'gyarah', 'बारह': 'barah', 'पंद्रह': 'pandrah', 'बीस': 'bees', 'पच्चीस': 'pachees', 'तीस': 'tees', 'चालीस': 'chalees', 'पचास': 'pachas', 'सौ': 'sau', 'हजार': 'hazaar', 'हज़ार': 'hazaar', 'लाख': 'lakh', 'डेढ़': 'dedh', 'ढाई': 'dhai',
    'को': 'ko', 'ने': 'ne', 'से': 'se', 'का': 'ka', 'के': 'ke', 'की': 'ki', 'और': 'aur', 'में': 'mein', 'मे': 'mein',
    'आज': 'aaj', 'कल': 'kal', 'हमने': 'humne', 'मैंने': 'maine', 'मैने': 'maine', 'हम': 'hum', 'भाई': 'bhai', 'जी': 'ji',
    'रुपये': 'rupaye', 'रुपए': 'rupaye', 'रुपया': 'rupaye', 'रूपये': 'rupaye', 'रेट': 'rate', 'टोटल': 'total', 'कुल': 'kul',
    'दिया': 'diya', 'दिए': 'diye', 'दिये': 'diye', 'दी': 'di', 'भेजा': 'bheja', 'भेजे': 'bheje', 'बेचा': 'becha', 'बेचे': 'beche', 'बिल': 'bill', 'बनाओ': 'banao', 'बना': 'bana',
    'नकद': 'cash', 'नगद': 'cash', 'कैश': 'cash', 'उधार': 'udhaar', 'जमा': 'jama', 'किए': 'kiye', 'किये': 'kiye', 'किया': 'kiya', 'मिले': 'mile', 'मिल': 'mil', 'गए': 'gaye', 'गये': 'gaye', 'हां': 'haan', 'हाँ': 'haan', 'नहीं': 'nahi',
    'कार्टन': 'carton', 'डिब्बा': 'dibba', 'डिब्बे': 'dibbe', 'बोरी': 'bori', 'बोरा': 'bora', 'पीस': 'piece', 'नग': 'nag', 'किलो': 'kilo', 'पैकेट': 'packet', 'दर्जन': 'dozen', 'लीटर': 'litre', 'मीटर': 'meter', 'बॉक्स': 'box', 'पेटी': 'peti', 'बैग': 'bag', 'सेट': 'set',
  };
  const VOW = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऋ': 'ri', 'ऑ': 'o' };
  const MAT = { 'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ृ': 'ri', 'ॉ': 'o', 'ॅ': 'e' };
  const CON = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h' };
  const NUKTA = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f' };
  function translitWord(w) {
    let out = ''; const ch = [...w];
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (CON[c]) {
        let base = CON[c];
        if (ch[i + 1] === '़') { base = NUKTA[c] || base; i++; }
        const n = ch[i + 1];
        if (MAT[n]) { out += base + MAT[n]; i++; } else if (n === '्') { out += base; i++; } else if (n === undefined) out += base; else out += base + 'a';
      } else if (VOW[c]) out += VOW[c];
      else if (c === 'ं' || c === 'ँ') out += 'n';
      else if (c === 'ः') out += 'h';
      else out += c;
    }
    return out;
  }
  P.toRoman = (text) => String(text || '').replace(/[०-९]/g, (d) => '०१२३४५६७८९'.indexOf(d))
    .split(/(\s+|,|\.(?!\d))/).map((w) => (DEV_WORD[w] ? DEV_WORD[w] : /[ऀ-ॿ]/.test(w) ? translitWord(w) : w)).join('');

  /* ---------- 2. Vocabulary ---------- */
  const set = (s) => new Set(s.split(/\s+/).filter(Boolean));
  const NUMW = { ek: 1, ik: 1, one: 1, do: 2, two: 2, teen: 3, tin: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, chhah: 6, che: 6, six: 6, saat: 7, sat: 7, seven: 7, aath: 8, ath: 8, eight: 8, nau: 9, nine: 9, das: 10, dus: 10, ten: 10, gyarah: 11, eleven: 11, barah: 12, baarah: 12, twelve: 12, pandrah: 15, fifteen: 15, bees: 20, bis: 20, twenty: 20, pachees: 25, pachis: 25, tees: 30, thirty: 30, chalees: 40, chalis: 40, forty: 40, pachas: 50, pachaas: 50, fifty: 50, sau: 100, hundred: 100, dedh: 1.5, dhai: 2.5, adha: 0.5 };
  const AMBIG_NUM = set('do tin che sat ath ik one');          // only numbers when a unit / multiplier follows
  const MULT = { sau: 100, hundred: 100, hazaar: 1000, hazar: 1000, hajar: 1000, hajaar: 1000, thousand: 1000, lakh: 100000, lac: 100000, lakhs: 100000, crore: 1e7, karod: 1e7 };
  const UNITS = {
    carton: 'Carton', ctn: 'Carton', karton: 'Carton', box: 'Box', boxes: 'Box', dabba: 'Box', dabbe: 'Box', dibba: 'Dibba', dibbe: 'Dibba', piece: 'Piece', pieces: 'Piece', pc: 'Piece', pcs: 'Piece', peace: 'Piece', nag: 'Piece', nos: 'Nos', number: 'Nos',
    kg: 'Kg', kgs: 'Kg', kilo: 'Kg', kilogram: 'Kg', gram: 'Gram', grams: 'Gram', gm: 'Gram', litre: 'Litre', liter: 'Litre', ltr: 'Litre', litres: 'Litre', bori: 'Bori', bora: 'Bori', bore: 'Bori', boriyan: 'Bori', katta: 'Bag', bag: 'Bag', bags: 'Bag', thaila: 'Bag',
    packet: 'Packet', pkt: 'Packet', pack: 'Packet', peti: 'Peti', dozen: 'Dozen', darjan: 'Dozen', dz: 'Dozen', meter: 'Meter', metre: 'Meter', mtr: 'Meter', feet: 'Feet', ft: 'Feet', foot: 'Feet', ton: 'Ton', tonne: 'Ton', quintal: 'Quintal', qtl: 'Quintal',
    trolley: 'Trolley', set: 'Set', pair: 'Pair', jodi: 'Pair', roll: 'Roll', bundle: 'Bundle', gaddi: 'Bundle', unit: 'Unit', bottle: 'Bottle', can: 'Can', drum: 'Drum', bucket: 'Bucket', balti: 'Bucket', sheet: 'Sheet', coil: 'Coil', tin_unit: 'Tin',
  };
  const unitOf = (w) => UNITS[w] || (w.endsWith('s') && UNITS[w.slice(0, -1)]) || (w.endsWith('es') && UNITS[w.slice(0, -2)]) || null;
  const SIZE = set('mm cm inch inches in" sutar soot gauge watt w volt v hp kva amp amps ah mah gb tb');
  const PRICE_AFTER = set('rs rupay rupaye rupaiye rupee rupees rupiya rupya inr /- ka ke ki kaa wala wale waala');
  const PRICE_BEFORE = set('rs @ rate at price for keemat kimat daam dam');
  const RATE_WORDS = set('per each prati har rate wala wale waala @ at');
  const TOTAL_WORDS = set('total kul sab poora pura mein me overall');
  const PAY_WORDS = set('jama payment received receive recieved mil mile mila milgaye bhugtan chukaya chuka chukaye advance paid_back wapas');
  const SALE_WORDS = set('diya diye di de becha beche bechi bheja bheje bheji sold sale sell bill billing bills becha bika bike gaya');
  const CASH_WORDS = set('cash nakad nagad naqad upi paytm gpay phonepe online paid');
  const CREDIT_WORDS = set('udhaar udhar udhari credit baaki baki');
  const HONOR = set('ji bhai bhaiya sir sahab saab babu seth bhaisahab madam');
  const SPLIT = set('aur and plus & ,');
  const FILLER = set(`aaj kal parso abhi abi humne hamne humlog hum maine mene main mai mujhe mera meri hamara ko ke ka ki kaa kee liye liya lie rupay rupaye rupaiye rupee rupees rupiya rupya rs inr
    diye diya diyaa di de do dena diyo dijiye dedo bheja bheje bheji becha beche bechi bika bike sale sold sell sells selling bill billing bills invoice banao bana banado banaiye banaye bnao likho likh entry
    karo kar kardo kariye kiya kiye kia hai hain tha the thi gaya gaye gayi ho hua hue please plz pls yaar ok okay haan wala wale wali waala maal saman samaan item items a an of at with by also bhi sirf only
    rate per each prati har total kul sab poora pura mein me se ne to from for unko usko isko inko unhe use naam name customer party grahak mil gye ji bhai bhaiya sir sahab saab babu seth
    jama payment received receive recieved mile mila milgaye bhugtan chukaya chuka chukaye advance wapas cash nakad nagad naqad upi paytm gpay phonepe online paid udhaar udhar udhari credit baaki baki
    @ /- keemat kimat daam dam price diyea
    hisaab hisab hisaap hisaabse hisabse hisaab-se iska iski iske uska uski uske inka unka isse usse banaya banayi banaye bnaya banake banwao bhejo bhijwa bhijwaya bheja-hai
    bhav bhaav ret rait`);
  const RATE_HINT = set('hisaab hisab hisaap hisaabse hisabse bhav bhaav ret rait');   // "8 rupaye ke hisaab se" = per piece

  /* ---------- 3. Fuzzy matching ---------- */
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const phon = (s) => norm(s).replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u').replace(/aa/g, 'a').replace(/sh/g, 's').replace(/ph/g, 'f')
    .replace(/w/g, 'v').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/q/g, 'k').replace(/z/g, 'j').replace(/(.)\1+/g, '$1');
  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  const ratio = (a, b) => (!a || !b ? 0 : 1 - lev(a, b) / Math.max(a.length, b.length));
  P.ratio = ratio;
  function tokenSim(a, b) {
    const na = norm(a), nb = norm(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    const hasDigit = /\d/.test(na) || /\d/.test(nb);
    const pa = phon(na), pb = phon(nb);
    if (hasDigit) return pa === pb ? 0.95 : Math.min(0.55, ratio(pa, pb)); // model codes must match closely
    if (pa === pb) return 0.95;
    let r = ratio(pa, pb);
    const sk = (s) => s.replace(/[aeiouy]/g, '');
    if (sk(pa).length >= 3 && sk(pa) === sk(pb)) r = Math.max(r, 0.85);
    const [sh, lo] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
    if (sh.length >= 3 && lo.startsWith(sh)) r = Math.max(r, 0.78 + 0.2 * (sh.length / lo.length));
    return r;
  }
  P.tokenSim = tokenSim;
  const nameTokens = (s) => String(s || '').toLowerCase().replace(/([a-z])-(?=[a-z0-9])/g, '$1 ').split(/[\s/_,.()]+/).map(norm).filter(Boolean);

  /** Score 0..1 of spoken phrase tokens against an item name. */
  function itemScore(phraseToks, name) {
    const it = nameTokens(name);
    if (!phraseToks.length || !it.length) return 0;
    const bestF = phraseToks.map((p) => Math.max(...it.map((t) => tokenSim(p, t))));
    const bestR = it.map((t) => Math.max(...phraseToks.map((p) => tokenSim(p, t))));
    const keep = (v) => (v >= 0.7 ? v : 0);
    const recall = bestF.map(keep).reduce((a, b) => a + b, 0) / phraseToks.length;
    const precision = bestR.map(keep).reduce((a, b) => a + b, 0) / it.length;
    const f = recall + precision ? (2 * recall * precision) / (recall + precision) : 0;
    const jp = phon(phraseToks.join('')), ji = phon(it.join(''));
    const whole = ratio(jp, ji);
    let contain = 0;
    if (jp.length >= 4 && ji.length >= 4 && (ji.includes(jp) || jp.includes(ji))) contain = 0.8 + 0.2 * (Math.min(jp.length, ji.length) / Math.max(jp.length, ji.length));
    const recallScore = recall >= 0.8 ? 0.72 + 0.28 * precision : 0;
    return Math.min(1, Math.max(0.7 * f + 0.3 * whole, whole, contain, recallScore));
  }
  P.itemScore = (phrase, name) => itemScore(nameTokens(phrase), name);

  P.AUTO = 0.72;    // auto-select threshold
  P.SUGGEST = 0.38; // show as suggestion
  function rank(list, scoreFn) {
    return list.map((x) => ({ x, score: scoreFn(x) })).filter((r) => r.score >= P.SUGGEST).sort((a, b) => b.score - a.score);
  }
  /** Picks the best item: auto only if clearly ahead of the next. */
  P.matchItem = (phrase, items) => {
    const toks = Array.isArray(phrase) ? phrase : nameTokens(phrase);
    const r = rank(items || [], (it) => itemScore(toks, it.name)).slice(0, 5);
    const best = r[0], second = r[1];
    const exact = best && norm(toks.join('')) === norm(best.x.name);
    const auto = best && (exact || (best.score >= P.AUTO && (!second || best.score - second.score >= 0.08 || best.score >= 0.97 && second.score < 0.97)));
    return { item: auto ? best.x : null, score: best ? best.score : 0, candidates: r.map((c) => ({ item: c.x, score: Math.round(c.score * 100) / 100 })) };
  };
  P.matchParty = (spoken, parties) => {
    const st = nameTokens(spoken);
    if (!st.length) return { match: null, score: 0, candidates: [] };
    const score = (p) => {
      const pt = nameTokens(p.name);
      if (!pt.length) return 0;
      const full = ratio(phon(st.join('')), phon(pt.join('')));
      const toks = st.map((s) => Math.max(...pt.map((t) => tokenSim(s, t))));
      const avg = toks.reduce((a, b) => a + b, 0) / toks.length;
      const allHit = toks.every((v) => v >= 0.8) ? avg * (0.85 + 0.15 * Math.min(1, st.length / pt.length)) : 0;
      const first = st.length === 1 ? tokenSim(st[0], pt[0]) * 0.92 : 0;
      return Math.max(full, allHit, first);
    };
    const r = rank(parties || [], score).slice(0, 4);
    const best = r[0], second = r[1];
    const auto = best && best.score >= 0.84 && (!second || best.score - second.score >= 0.06);
    return { match: auto ? best.x : null, score: best ? best.score : 0, candidates: r.map((c) => ({ party: c.x, score: Math.round(c.score * 100) / 100 })) };
  };

  /* ---------- 4. Tokenising & numbers ---------- */
  function lex(raw) {
    let t = P.toRoman(raw).toLowerCase();
    t = t.replace(/(\d),(?=\d{2,3}\b)/g, '$1')                 // 10,000 → 10000
      .replace(/₹\s*/g, ' rs ').replace(/\/-/g, ' rs ').replace(/\brs\.?/g, ' rs ')
      .replace(/(\d+(?:\.\d+)?)\s*k\b/g, (m, n) => String(Math.round(parseFloat(n) * 1000)))
      .replace(/(\d)\s*(x|×)\s*(\d)/g, '$1 $3')
      .replace(/(\d)([a-z]{2,})/g, (m, d, w) => (unitOf(w) && !SIZE.has(w) ? `${d} ${w}` : m)) // 10kg → 10 kg (but keep 10mm, c8i)
      .replace(/[;:!?()[\]{}"।|]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/,/g, ' , ').replace(/\s+/g, ' ').trim();
    const raw0 = t.split(' ').filter(Boolean);
    // merge number + size word → item token ("2 inch" → "2inch")
    const words = [];
    for (let i = 0; i < raw0.length; i++) {
      if (/^\d+(\.\d+)?$/.test(raw0[i]) && SIZE.has(raw0[i + 1])) { words.push(raw0[i] + raw0[i + 1].replace(/"/, 'inch')); i++; } else words.push(raw0[i]);
    }
    // number words → numbers ("das hazaar" → 10000, "do sau" → 200)
    const out = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i], nx = words[i + 1];
      let val = null;
      if (/^\d+(\.\d+)?$/.test(w)) val = parseFloat(w);
      else if (NUMW[w] !== undefined && (!AMBIG_NUM.has(w) || (nx && (unitOf(nx) || MULT[nx] || NUMW[nx] !== undefined)))) val = NUMW[w];
      else if (MULT[w] && (!out.length || out[out.length - 1].num === undefined)) val = MULT[w]; // bare "hazaar" = 1000
      if (val === null) { out.push({ w }); continue; }
      let j = i + 1;
      while (j < words.length) {
        const m = MULT[words[j]];
        if (m && (val < m || w === 'sau')) { val *= m; j++; continue; }
        const nn = /^\d+(\.\d+)?$/.test(words[j]) ? parseFloat(words[j]) : null;
        const prevMult = MULT[words[j - 1]];
        if (prevMult && nn !== null && nn < prevMult) { val += nn; j++; continue; }   // "5 hazaar 500"
        break;
      }
      out.push({ w: String(val), num: val }); i = j - 1;
    }
    // v47: voice typing sometimes writes the same quantity twice ("chhah pad six aquarium filter", "teen three bottle")
    // → one quantity. Not when it is clearly a price ("10 piece 10 ka", "5 bori 5 rupaye").
    const PRICEW = new Set(['ka', 'ki', 'ke', 'wala', 'wali', 'wale', 'rs', 'rupaye', 'rupay', 'rupees', 'rupiya', 'rate', '@', 'per']);
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i].num === undefined) continue;
      const nx = out[i + 1], nx2 = out[i + 2], after = (k) => (out[k] ? out[k].w : '');
      if (nx.num !== undefined && nx.num === out[i].num && !PRICEW.has(after(i + 2))) { out.splice(i + 1, 1); continue; }
      if (nx2 && nx.num === undefined && nx.w.length <= 4 && !unitOf(nx.w) && !PRICEW.has(nx.w) && nx2.num === out[i].num && !PRICEW.has(after(i + 3))) out.splice(i + 1, 2);
    }
    return out;
  }

  /* ---------- 5. Parse ---------- */
  const title = (s) => s.split(' ').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

  /** v10.5: a 10-digit Indian mobile in the sentence ("number 98765 43210 par bhejo") → { phone, rest } · else null */
  const PHONE_RE = /(?:\b(?:unka|inka|uska|iska|party\s+ka|ka|ke|ki)\s+)?(?:\b(?:mobile|mob|phone|fone|whatsapp|watsapp|contact|number|nambar|nmbr|no)\b[\s.:-]*){0,3}(?:\+?\b91[\s-]?)?\b([6-9](?:[\s-]?\d){9})\b(?:\s*(?:hai|h|par|pe|per)\b)?(?:\s*(?:bhej(?:o|do|dena|dijiye|de)?|send)\b)?/i;
  P.findPhone = (text) => {
    const t = P.toRoman(text), m = t.match(PHONE_RE);
    if (!m) return null;
    return { phone: m[1].replace(/\D/g, ''), rest: (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
  };

  P.parse = (raw, ctx = {}) => {
    const items = ctx.items || [], parties = ctx.parties || [];
    const ph = P.findPhone(raw);                               // the mobile number is not a quantity or a price
    let toks = lex(ph ? ph.rest : raw);
    const words = toks.map((t) => t.w);
    const has = (S) => words.some((w) => S.has(w));
    const res = { intent: 'unknown', raw, roman: P.toRoman(raw), cash: has(CASH_WORDS), credit: has(CREDIT_WORDS), party: { spoken: null, match: null, score: 0, candidates: [] }, lines: [], amount: null };

    // --- party: Hindi anchors (ko / ne / se) → name before; English (to / from) → name after
    let span = null;
    const isNameTok = (t) => t && t.num === undefined && !FILLER.has(t.w) && !unitOf(t.w) && !SPLIT.has(t.w) && !/\d/.test(t.w);
    for (let i = 0; i < toks.length && !span; i++) {
      const w = toks[i].w;
      if (['ko', 'ne', 'se'].includes(w)) {
        if (w === 'se' && (toks[i - 1] && (toks[i - 1].w === 'rate' || toks[i - 1].num !== undefined))) continue;
        let j = i - 1; const name = [];
        while (j >= 0 && name.length < 3) {
          if (HONOR.has(toks[j].w)) { j--; continue; }
          if (!isNameTok(toks[j])) break;
          name.unshift(toks[j].w); j--;
        }
        if (name.length) span = { from: j + 1, to: i, name: name.join(' ') };
      } else if (w === 'to' || w === 'from' || (w === 'for' && toks[i + 1] && toks[i + 1].num === undefined)) {
        let j = i + 1; const name = [];
        while (j < toks.length && name.length < 3 && isNameTok(toks[j])) { name.push(toks[j].w); j++; }
        if (name.length) span = { from: i, to: j - 1, name: name.join(' ') };
      }
    }
    if (!span && parties.length) {
      // no anchor: look for a known party name anywhere
      for (let i = 0; i < toks.length && !span; i++) {
        if (!isNameTok(toks[i])) continue;
        const two = isNameTok(toks[i + 1]) ? `${toks[i].w} ${toks[i + 1].w}` : null;
        for (const cand of [two, toks[i].w].filter(Boolean)) {
          const m = P.matchParty(cand, parties);
          if (m.match && m.score >= 0.88) { span = { from: i, to: i + cand.split(' ').length - 1, name: cand }; break; }
        }
      }
    }
    // v47: "… chhah aquarium filter Nitin ko di" — words right after a quantity are goods, not the party name
    if (span && ['ko', 'ne', 'se'].includes(toks[span.to].w) && span.to - span.from >= 2 && span.from > 0 && toks[span.from - 1].num !== undefined) {
      const full = P.matchParty(span.name, parties);
      if (!(full.match && full.score >= 0.88)) {
        const last = span.to - 1;
        let from = last;
        if (last - 1 >= span.from) { const m2 = P.matchParty(`${toks[last - 1].w} ${toks[last].w}`, parties); if (m2.match && m2.score >= 0.88) from = last - 1; }
        span = { from, to: span.to, name: toks.slice(from, last + 1).map((t) => t.w).join(' ') };
      }
    }
    if (span) {
      res.party.spoken = title(span.name);
      Object.assign(res.party, P.matchParty(span.name, parties));
      toks = toks.filter((_, k) => k < span.from || k > span.to);
    }

    // --- segments (split on aur / and / , ); price-only segments join the previous one
    const segs = [[]];
    for (const t of toks) { if (SPLIT.has(t.w)) { if (segs[segs.length - 1].length) segs.push([]); } else segs[segs.length - 1].push(t); }
    const isItemWord = (t) => t.num === undefined && !FILLER.has(t.w) && !unitOf(t.w) && !SPLIT.has(t.w) && !PAY_WORDS.has(t.w) && !SALE_WORDS.has(t.w) && !CASH_WORDS.has(t.w) && !CREDIT_WORDS.has(t.w);
    // v10.5: several goods without "aur" — "10 bori cement 380 ka 5 box tiles 450 ka" · "cement 10 bori tiles 5 box"
    const priceNext = (t) => t && (PRICE_AFTER.has(t.w) || TOTAL_WORDS.has(t.w) || RATE_WORDS.has(t.w));
    const priceBefore = (t) => t && (PRICE_BEFORE.has(t.w) || RATE_WORDS.has(t.w));
    const splitMore = (seg) => {
      const out = [[]];
      seg.forEach((t, k) => {
        const cur = out[out.length - 1], nx = seg[k + 1], pv = seg[k - 1];
        const fi = cur.findIndex(isItemWord), hasNum = cur.some((x) => x.num !== undefined);
        let cut = false;
        // a new "qty unit" (or "qty item") after a line that already has its goods and a number
        if (fi >= 0 && hasNum && t.num !== undefined && !priceBefore(pv) && nx && !SIZE.has(nx.w)
          && (unitOf(nx.w) || (isItemWord(nx) && !priceNext(nx)))) cut = true;
        // item first: "cement 10 bori | tiles 5 box"
        if (!cut && fi >= 0 && isItemWord(t) && !SIZE.has(t.w) && pv && pv.num === undefined && !isItemWord(pv)
          && cur.slice(fi + 1).some((x) => x.num !== undefined)) cut = true;
        if (cut && cur.length) out.push([t]); else cur.push(t);
      });
      return out;
    };
    const merged = [];
    for (const s of segs.flatMap(splitMore)) { if (!s.length) continue; if (merged.length && !s.some(isItemWord)) merged[merged.length - 1].push(...s); else merged.push(s); }

    const payIntent = has(PAY_WORDS);
    for (const seg of merged) {
      const nums = [];
      seg.forEach((t, k) => { if (t.num !== undefined) nums.push(k); });
      let qtyK = null, priceK = null, kind = null, strong = false;
      // price: number with a money marker around it
      for (const k of nums) {
        const a = seg[k + 1] ? seg[k + 1].w : '', b = seg[k - 1] ? seg[k - 1].w : '', a2 = seg[k + 2] ? seg[k + 2].w : '';
        if (PRICE_AFTER.has(a) || PRICE_BEFORE.has(b) || TOTAL_WORDS.has(a) || TOTAL_WORDS.has(b) || RATE_WORDS.has(a) || RATE_WORDS.has(b)) {
          priceK = k;
          const a3 = seg[k + 3] ? seg[k + 3].w : '';
          if (RATE_HINT.has(a) || RATE_HINT.has(a2) || RATE_HINT.has(a3)) { kind = 'rate'; strong = true; }
          else if (TOTAL_WORDS.has(a) || TOTAL_WORDS.has(b) || TOTAL_WORDS.has(a2) || b === 'for' || ((a === 'rs' || /^rup/.test(a)) && (a2 === 'ke' || a2 === 'mein' || a2 === 'me'))) { kind = 'total'; strong = TOTAL_WORDS.has(a) || TOTAL_WORDS.has(b) || TOTAL_WORDS.has(a2); }
          else if (RATE_WORDS.has(a) || RATE_WORDS.has(b) || RATE_WORDS.has(a2) || a === 'ka' || a === 'ki' || a === 'wala' || a2 === 'ka' || a2 === 'ki' || a2 === 'wala') { kind = 'rate'; strong = RATE_WORDS.has(a) || RATE_WORDS.has(b) || RATE_WORDS.has(a2); }
        }
      }
      // quantity: number followed by a unit, else first number that isn't the price
      for (const k of nums) if (k !== priceK && seg[k + 1] && unitOf(seg[k + 1].w)) { qtyK = k; break; }
      if (qtyK === null) qtyK = nums.find((k) => k !== priceK) ?? null;
      if (priceK === null) { const rest = nums.filter((k) => k !== qtyK); if (rest.length) priceK = rest[0]; }
      if (qtyK === null && priceK !== null && nums.length === 1 && !(seg[priceK + 1] && PRICE_AFTER.has(seg[priceK + 1].w)) && !(seg[priceK - 1] && PRICE_BEFORE.has(seg[priceK - 1].w))) { qtyK = priceK; priceK = null; }
      const unitTok = (qtyK !== null && seg[qtyK + 1] && unitOf(seg[qtyK + 1].w)) ? seg[qtyK + 1].w : (seg.find((t) => unitOf(t.w)) || {}).w;
      const phrase = seg.filter((t, k) => k !== qtyK && k !== priceK && isItemWord(t)).map((t) => t.w);
      if (!phrase.length) { if (payIntent || !merged.some((s) => s.some(isItemWord))) continue; else continue; }
      const m = P.matchItem(phrase, items);
      res.lines.push({
        spoken: title(phrase.join(' ')), phrase, item: m.item, score: m.score, candidates: m.candidates,
        qty: qtyK !== null ? seg[qtyK].num : 1, unit: unitTok ? unitOf(unitTok) : null,
        amount: priceK !== null ? seg[priceK].num : null, amountKind: priceK !== null ? kind : null, kindStrong: strong,
      });
    }

    if (ph) res.phone = ph.phone;
    if (payIntent && (!res.lines.length || res.lines.every((l) => !l.item && l.score < P.SUGGEST))) {
      const n = toks.find((t) => t.num !== undefined);
      res.intent = n ? 'payment' : 'unknown';
      res.amount = n ? n.num : null;
      res.lines = [];
    } else if (res.lines.length) res.intent = 'sale';
    return res;
  };

  /** Rate for a line: honours user override, explicit "per"/"total", else compares with stock rate. */
  P.resolveRate = (line, item) => {
    const qty = Number(line.qty) || 1;
    const stockRate = item ? Number(item.rate) || 0 : 0;
    if (line.amount === null || line.amount === undefined) return { rate: stockRate, kind: 'stock', guessed: false };
    const a = Number(line.amount);
    let kind = line.kindOverride || (line.kindStrong ? line.amountKind : null), guessed = false;
    if (!kind) {
      // v38: the price the shop SAYS is the rate (any price — not pulled towards the stock rate).
      // Only when it is clearly the whole amount ("10 bori 3800" with stock ₹380) is it split per unit.
      kind = line.amountKind || 'rate';
      if (kind === 'rate' && qty > 1 && stockRate > 0 && a >= stockRate * 3 && Math.abs(a / qty - stockRate) <= stockRate * 0.5) { kind = 'total'; guessed = true; }
    }
    return { rate: kind === 'total' ? Math.round((a / qty) * 100) / 100 : a, kind, guessed };
  };

  /** Maps an AI JSON result ({intent, party_name, payment_mode, amount, lines:[{item, qty, unit, amount, amount_kind}]}) to the same shape. */
  P.fromStructured = (ai, raw, ctx = {}) => {
    const items = ctx.items || [], parties = ctx.parties || [];
    const res = { intent: ai.intent === 'payment' ? 'payment' : ai.intent === 'sale' ? 'sale' : 'unknown', raw, roman: P.toRoman(raw), ai: true,
      cash: ai.payment_mode === 'cash', credit: ai.payment_mode === 'credit', party: { spoken: null, match: null, score: 0, candidates: [] }, lines: [], amount: ai.amount ?? null };
    if (ai.party_name) { res.party.spoken = title(String(ai.party_name).toLowerCase()); Object.assign(res.party, P.matchParty(ai.party_name, parties)); }
    for (const l of ai.lines || []) {
      if (!l || !l.item) continue;
      const m = P.matchItem(l.item, items);
      const kind = l.amount_kind === 'total' || l.amount_kind === 'rate' ? l.amount_kind : null;
      res.lines.push({ spoken: title(String(l.item).toLowerCase()), phrase: nameTokens(l.item), item: m.item, score: m.score, candidates: m.candidates,
        qty: Number(l.qty) > 0 ? Number(l.qty) : 1, unit: l.unit ? (unitOf(String(l.unit).toLowerCase()) || title(String(l.unit))) : null,
        amount: Number(l.amount) > 0 ? Number(l.amount) : null, amountKind: kind, kindStrong: !!kind });
    }
    if (res.intent === 'sale' && !res.lines.length) res.intent = 'unknown';
    return res;
  };

  /** How "complete" a parse is — used to decide whether to ask the AI. */
  P.quality = (r) => {
    if (!r || r.intent === 'unknown') return 0;
    if (r.intent === 'payment') return r.party.match && r.amount ? 1 : 0.5;
    const lineOk = r.lines.filter((l) => l.item).length / r.lines.length;
    return (r.party.match ? 0.4 : r.party.spoken ? 0.25 : 0) + 0.6 * lineOk;
  };

  P.unitOf = unitOf;
  if (root.PK) root.PK.parser = P; else if (typeof module !== 'undefined') module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
