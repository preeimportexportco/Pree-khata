// /api/bill-pdf (v12.1) — a bill as a PDF, for WhatsApp.
//   POST { action:'link', invoice_no, client_id? }  (logged in: own shop · Super Admin: shop being viewed)
//        → { url } = /api/bill-pdf?t=<signed token>  (valid 90 days, only this one bill of this one shop)
//   GET  ?t=<token>  (no login — the person on WhatsApp opens it) → application/pdf
// The token is HMAC-signed with a server secret, so a link cannot be changed to open another bill.
import crypto from 'node:crypto';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { REGULAR, BOLD } from './_lib/font-dejavu.js';
import { HttpError, clientIp, getCaller, handler, memLimit, send, serviceClient } from './_lib/common.js';

const DAYS = 90;
const secret = () => crypto.createHash('sha256').update(`pk-bill-link:${process.env.PK_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''}`).digest();
const b64u = (b) => Buffer.from(b).toString('base64url');
const sign = (s) => b64u(crypto.createHmac('sha256', secret()).update(s).digest().subarray(0, 18));
export function makeToken(clientId, invoiceNo, days = DAYS) {
  const body = b64u(JSON.stringify({ c: String(clientId), i: String(invoiceNo), e: Math.floor(Date.now() / 1000) + days * 86400 }));
  return `${body}.${sign(body)}`;
}
export function readToken(t) {
  const [body, sig] = String(t || '').split('.');
  if (!body || !sig || sig.length > 40) return null;
  const want = sign(body);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  let v; try { v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!v || !v.c || !v.i || !(v.e > Date.now() / 1000)) return null;
  return v;
}

/* ---------------- data ---------------- */
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
export async function loadBill(sb, clientId, invoiceNo) {
  const [{ data: rows, error }, { data: client }] = await Promise.all([
    sb.from('bills').select('*').eq('client_id', clientId).eq('invoice_no', invoiceNo).order('id'),
    sb.from('clients').select('*').eq('id', clientId).maybeSingle(),
  ]);
  if (error) throw new HttpError(500, error.message);
  if (!rows || !rows.length || !client) return null;
  const refs = [...new Set(rows.map((r) => r.item_ref).filter(Boolean))];
  const [{ data: items }, { data: parties }] = await Promise.all([
    refs.length ? sb.from('items').select('id,unit').in('id', refs) : { data: [] },
    sb.from('parties').select('*').eq('client_id', clientId).eq('name', rows[0].party_name).limit(1),
  ]);
  return { rows, client, items: items || [], party: (parties || [])[0] || { name: rows[0].party_name } };
}

/* ---------------- words (Indian system) ---------------- */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (x) => (x < 20 ? ONES[x] : `${TENS[Math.floor(x / 10)]}${x % 10 ? ` ${ONES[x % 10]}` : ''}`);
const three = (x) => `${x >= 100 ? `${ONES[Math.floor(x / 100)]} Hundred${x % 100 ? ' ' : ''}` : ''}${x % 100 ? two(x % 100) : ''}`;
export function inWords(amount) {
  let r = Math.floor(n(amount)); const p = Math.round((n(amount) - r) * 100);
  if (r === 0 && !p) return 'Zero Rupees Only';
  const parts = [];
  const cr = Math.floor(r / 1e7); r %= 1e7; const lk = Math.floor(r / 1e5); r %= 1e5; const th = Math.floor(r / 1e3); r %= 1e3;
  if (cr) parts.push(`${cr >= 100 ? three(cr) : two(cr)} Crore`);
  if (lk) parts.push(`${two(lk)} Lakh`);
  if (th) parts.push(`${two(th)} Thousand`);
  if (r) parts.push(three(r));
  return `${parts.join(' ') || 'Zero'} Rupees${p ? ` and ${two(p)} Paise` : ''} Only`;
}

/* ---------------- PDF ---------------- */
const SAFE = /[^\u0020-\u007E\u00A0-\u00FF\u2013\u2014\u2018-\u201D\u2022\u2026\u20B9\u2713\u00D7]/g;
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(SAFE, '?').trim();
const money = (v) => `₹${r2(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qtyTxt = (v) => (Number.isInteger(n(v)) ? String(n(v)) : r2(v).toString());
const fmtDate = (d) => { const x = new Date(d); return Number.isNaN(x.getTime()) ? '' : x.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' }); };   // v64: dd/mm/yyyy

export async function buildPdf({ rows, client, items, party }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const F = await doc.embedFont(Buffer.from(REGULAR, 'base64'), { subset: true });
  const B = await doc.embedFont(Buffer.from(BOLD, 'base64'), { subset: true });
  const r0 = rows[0], inv = clean(r0.invoice_no);
  doc.setTitle(`Bill ${inv} — ${clean(client.business_name)}`); doc.setAuthor(clean(client.business_name)); doc.setCreator('Pree Bolta Sunta Khata'); doc.setProducer('Pree Bolta Sunta Khata');
  const W = 595.28, H = 841.89, M = 40, ink = rgb(0.07, 0.09, 0.15), grey = rgb(0.4, 0.43, 0.5), line = rgb(0.82, 0.84, 0.88), accent = rgb(0.15, 0.39, 0.92);
  let page = doc.addPage([W, H]), y = H - M;
  const T = (s, x, yy, { f = F, size = 10, color = ink, right = false, center = false } = {}) => {
    const t = clean(s); const w = f.widthOfTextAtSize(t, size);
    page.drawText(t, { x: right ? x - w : center ? x - w / 2 : x, y: yy, size, font: f, color });
  };
  const wrap = (s, f, size, max) => {
    const words = clean(s).split(' '), out = []; let cur = '';
    for (const w of words) { const nx = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(nx, size) > max && cur) { out.push(cur); cur = w; } else cur = nx; }
    if (cur) out.push(cur); return out.length ? out : [''];
  };
  const hr = (yy, c = line, t = 0.8) => page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness: t, color: c });

  // header — shop
  const gstBill = !!client.gst_enabled && rows.some((r) => n(r.gst_amount) > 0);
  T(client.business_name, M, y - 18, { f: B, size: 20 });
  T(gstBill ? 'TAX INVOICE' : 'BILL / INVOICE', W - M, y - 14, { f: B, size: 12, color: accent, right: true });
  y -= 34;
  const addr = [client.address, client.place, client.pincode].filter(Boolean).join(', ');
  for (const l of wrap(addr, F, 9, 330)) { if (!l) break; T(l, M, y, { size: 9, color: grey }); y -= 12; }
  if (client.gstin) { T(`GSTIN: ${client.gstin}`, M, y, { size: 9, color: grey }); y -= 12; }
  y -= 4; hr(y, accent, 1.5); y -= 18;

  // bill + party
  const total = r2(rows.reduce((s, r) => s + n(r.total_amount), 0)), gst = r2(rows.reduce((s, r) => s + n(r.gst_amount), 0));
  T('Bill To', M, y, { size: 9, color: grey }); T('Bill No.', W - M - 150, y, { size: 9, color: grey }); T(inv, W - M, y, { f: B, size: 10, right: true });
  y -= 15;
  T(party.name || r0.party_name, M, y, { f: B, size: 12 }); T('Date', W - M - 150, y, { size: 9, color: grey }); T(fmtDate(r0.sale_date || r0.created_at), W - M, y, { size: 10, right: true });
  y -= 14;
  if (r0.created_by_name) T(`Billed by: ${r0.created_by_name}`, W - M, y, { size: 8, color: grey, right: true });
  const pl = [party.phone ? `Mobile: ${party.phone}` : '', party.gstin ? `GSTIN: ${party.gstin}` : '', [party.address, party.place, party.pincode].filter(Boolean).join(', ')].filter(Boolean);
  for (const l of pl) { for (const w of wrap(l, F, 9, 300)) { T(w, M, y, { size: 9, color: grey }); y -= 12; } }
  if (!pl.length) y -= 12;
  y -= 10;

  // table
  const col = { no: M + 4, item: M + 26, qty: M + 300, rate: M + 370, gst: M + 440, amt: W - M - 4 };
  const head = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 20, color: rgb(0.94, 0.96, 1) });
    T('#', col.no, y, { f: B, size: 9 }); T('Item', col.item, y, { f: B, size: 9 }); T('Qty', col.qty, y, { f: B, size: 9, right: true });
    T('Rate', col.rate, y, { f: B, size: 9, right: true }); T(gstBill ? 'GST' : '', col.gst, y, { f: B, size: 9, right: true }); T('Amount', col.amt, y, { f: B, size: 9, right: true });
    y -= 22;
  };
  head();
  const unitOf = (r) => (items.find((i) => String(i.id) === String(r.item_ref)) || {}).unit || '';
  let taxable = 0;
  rows.forEach((r, k) => {
    const lines = wrap(r.item_name, F, 10, 230);
    if (y - lines.length * 13 < M + 150) { page = doc.addPage([W, H]); y = H - M; head(); }
    const base = r2(n(r.total_amount) - n(r.gst_amount)); taxable += base;
    T(String(k + 1), col.no, y, { size: 9, color: grey });
    lines.forEach((l, j) => T(l, col.item, y - j * 13, { size: 10 }));
    T(`${qtyTxt(r.qty)} ${unitOf(r)}`.trim(), col.qty, y, { size: 10, right: true });
    T(money(r.rate), col.rate, y, { size: 10, right: true });
    if (gstBill) T(n(r.gst_amount) ? money(r.gst_amount) : '—', col.gst, y, { size: 9, color: grey, right: true });
    T(money(r.total_amount), col.amt, y, { size: 10, right: true });
    y -= Math.max(1, lines.length) * 13 + 6; hr(y + 13);
  });

  // totals
  y -= 8;
  const tot = (label, value, bold = false, color = ink) => { T(label, W - M - 160, y, { size: bold ? 11 : 10, f: bold ? B : F, color: bold ? ink : grey }); T(value, W - M, y, { size: bold ? 12 : 10, f: bold ? B : F, right: true, color }); y -= bold ? 18 : 14; };
  if (gstBill) {
    tot('Taxable value', money(taxable));
    const inter = client.state_code && party.state_code && String(client.state_code) !== String(party.state_code);
    if (inter) tot('IGST', money(gst)); else { tot('CGST', money(gst / 2)); tot('SGST', money(gst / 2)); }
  }
  page.drawLine({ start: { x: W - M - 165, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 1, color: ink });
  tot('Total', money(total), true);
  const st = r0.payment_status, paid = st === 'paid' && !n(r0.paid_amount) ? total : n(r0.paid_amount), due = r2(Math.max(0, total - paid));
  if (st === 'paid' || due <= 0) tot('Payment', 'Paid ✓', false, rgb(0.02, 0.5, 0.3));
  else { if (paid > 0) tot('Paid', money(paid)); tot('Baaki (due)', money(due), false, rgb(0.75, 0.1, 0.1)); }
  y -= 4;
  for (const l of wrap(`Amount in words: ${inWords(total)}`, F, 9, W - 2 * M)) { T(l, M, y, { size: 9, color: grey }); y -= 12; }

  // footer
  page.drawLine({ start: { x: M, y: M + 26 }, end: { x: W - M, y: M + 26 }, thickness: 0.6, color: line });
  T('Dhanyavaad! · Thank you for your business', M, M + 12, { size: 9, color: grey });
  T(`For ${client.business_name}`, W - M, M + 12, { size: 9, f: B, right: true });
  T('Computer generated bill · Pree Bolta Sunta Khata', W / 2, M - 4, { size: 7, color: grey, center: true });
  return doc.save();
}

/* ---------------- HTTP ---------------- */
const link = handler(async (req, body) => {
  if (body.action !== 'link') throw new HttpError(400, 'Unknown action');
  const caller = await getCaller(req);
  const cid = caller.profile.role === 'admin' ? String(body.client_id || '') : String(caller.profile.client_id || '');
  const inv = String(body.invoice_no || '').trim().slice(0, 40);
  if (!cid || !inv) throw new HttpError(400, 'Bill number chahiye');
  const sb = serviceClient();
  const { data, error } = await sb.from('bills').select('id').eq('client_id', cid).eq('invoice_no', inv).limit(1);
  if (error) throw new HttpError(500, error.message);
  if (!data || !data.length) throw new HttpError(404, `Bill ${inv} nahi mila`);
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https')).split(',')[0].trim();
  const base = host ? `${proto}://${host}` : '';
  return { url: `${base}/api/bill-pdf?t=${makeToken(cid, inv)}`, days: DAYS };
});

export default async function billPdf(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return link(req, res);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!memLimit(`${clientIp(req) || '-'}|bill-pdf-get`, 60, 60e3)) return send(res, 429, { error: 'Bahut zyada requests — 1 minute baad try kariye' });
  const t = new URL(req.url, 'http://x').searchParams.get('t');
  const v = readToken(t);
  if (!v) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Yeh bill link galat hai ya purana ho gaya (90 din). Dukaan se naya link mangiye.'); }
  try {
    const bill = await loadBill(serviceClient(), v.c, v.i);
    if (!bill) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Yeh bill ab nahi mila (shayad hata diya gaya).'); }
    const pdf = await buildPdf(bill);
    const name = `${String(v.i).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Length', String(pdf.length));
    return res.end(req.method === 'HEAD' ? undefined : Buffer.from(pdf));
  } catch (e) {
    console.error(e);
    res.statusCode = 500; res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('PDF banane mein dikkat — thodi der baad dobara kholiye.');
  }
}
