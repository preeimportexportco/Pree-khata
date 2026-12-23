// POST /api/eway — generate / update vehicle (Part-B) / cancel an E-Way Bill.
// Callable by the Super Admin, or by a shop owner / staff login for its OWN shop's bills only.
// body: { action: 'check'|'generate'|'update_vehicle'|'update_transporter'|'cancel', bill_ids: [...], vehicle_no, transporter_name,
//         transporter_id, distance_km, reason_code, reason_remark }
import { handler, getCaller, serviceClient, HttpError, displayOf, planPaused, planPausedError } from './_lib/common.js';
import { loadEwbConfig, nicCall, simulate } from './_lib/nic-ewb.js';

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const VEHICLE_RE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2}|TM[A-Z0-9]{6,})$/;
const RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const UQC = { bori: 'BAG', bag: 'BAG', kg: 'KGS', kgs: 'KGS', quintal: 'QTL', ton: 'TON', tonne: 'TON', piece: 'PCS', pcs: 'PCS', nos: 'NOS', litre: 'LTR', liter: 'LTR', packet: 'PAC', peti: 'BOX', carton: 'CTN', box: 'BOX', meter: 'MTR', metre: 'MTR', feet: 'OTH', trolley: 'OTH', hazaar: 'THD', dibba: 'NOS', dozen: 'DOZ' };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const snapRate = (r) => RATES.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a), 0);
const clean = (s, n) => String(s || '').replace(/[^\w\s,./()&-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const ddmmyyyy = (v) => { const s = String(v); const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00+05:30') : new Date(s); const p = (x) => String(x).padStart(2, '0'); const ist = new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60e3); return `${p(ist.getDate())}/${p(ist.getMonth() + 1)}/${ist.getFullYear()}`; };
const stateOf = (row) => Number(row.state_code) || (row.gstin && GSTIN_RE.test(row.gstin) ? Number(row.gstin.slice(0, 2)) : 0);

async function load(sb, caller, billIds) {
  if (!Array.isArray(billIds) || !billIds.length || billIds.length > 200) throw new HttpError(400, 'bill_ids required');
  const { data: bills, error } = await sb.from('bills').select('*').in('id', billIds);
  if (error) throw new HttpError(500, error.message);
  if (!bills.length) throw new HttpError(404, 'Bill not found');
  const clientId = String(bills[0].client_id);
  if (bills.some((b) => String(b.client_id) !== clientId)) throw new HttpError(400, 'All bills must belong to one client');
  if (caller.profile.role !== 'admin') {
    if (String(caller.profile.client_id) !== clientId) throw new HttpError(403, 'Not your bill');
  }
  const { data: client } = await sb.from('clients').select('*').eq('id', bills[0].client_id).single();
  if (caller.profile.role !== 'admin' && client.plan_status === 'Suspended') throw new HttpError(403, 'Account suspended — contact Pree Khata');
  if (caller.profile.role !== 'admin' && planPaused(client)) throw planPausedError();
  const { data: parties } = await sb.from('parties').select('*').eq('client_id', client.id);
  const party = (parties || []).find((p) => String(p.name).trim().toLowerCase() === String(bills[0].party_name).trim().toLowerCase()) || null;
  const names = [...new Set(bills.map((b) => b.item_name))];
  const { data: items } = await sb.from('items').select('*').eq('client_id', client.id).in('name', names);
  return { bills, client, party, items: items || [] };
}

function buildPayload({ bills, client, party, items }, t) {
  const missing = [];
  const gstin = String(client.gstin || '').toUpperCase();
  if (!GSTIN_RE.test(gstin)) missing.push('Client GSTIN (Admin → client → Edit)');
  if (!client.address) missing.push('Client address');
  if (!client.place) missing.push('Client place / city');
  if (!/^\d{6}$/.test(String(client.pincode || ''))) missing.push('Client pincode');
  const fromState = stateOf({ ...client, gstin });
  if (!fromState) missing.push('Client state code');
  if (!party) missing.push(`Party "${bills[0].party_name}" not found in Parties`);
  const pg = party ? String(party.gstin || '').toUpperCase() : '';
  if (party) {
    if (pg && !GSTIN_RE.test(pg)) missing.push(`Party GSTIN is invalid (${party.name})`);
    if (!party.address) missing.push(`Party address (${party.name})`);
    if (!party.place) missing.push(`Party place / city (${party.name})`);
    if (!/^\d{6}$/.test(String(party.pincode || ''))) missing.push(`Party pincode (${party.name})`);
    if (!stateOf({ ...party, gstin: pg })) missing.push(`Party state code (${party.name})`);
  }
  const toState = party ? stateOf({ ...party, gstin: pg }) : 0;
  const intra = fromState && fromState === toState;

  const itemList = bills.map((b) => {
    const it = items.find((i) => i.name === b.item_name) || {};
    const hsn = String(it.hsn_code || '').replace(/\D/g, '');
    if (!/^\d{4,8}$/.test(hsn)) missing.push(`HSN code for item "${b.item_name}" (Stock → Edit)`);
    const total = Number(b.total_amount) || 0, gst = Number(b.gst_amount) || 0, taxable = r2(total - gst);
    const rate = taxable > 0 ? snapRate((gst / taxable) * 100) : 0;
    const uqc = (it.uqc || UQC[String(it.unit || '').toLowerCase()] || 'OTH').toUpperCase();
    return { productName: clean(b.item_name, 100), productDesc: clean(b.item_name, 100), hsnCode: Number(hsn) || 0, quantity: Number(b.qty) || 0, qtyUnit: uqc,
      cgstRate: intra ? rate / 2 : 0, sgstRate: intra ? rate / 2 : 0, igstRate: intra ? 0 : rate, cessRate: 0, cessNonadvol: 0, taxableAmount: taxable, _gst: gst, _total: total };
  });

  const vehicle = String(t.vehicle_no || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!VEHICLE_RE.test(vehicle)) missing.push('Valid vehicle number (e.g. UP14AB1234)');
  const km = Math.round(Number(t.distance_km));
  if (!(km >= 0 && km <= 4000)) missing.push('Distance 0–4000 km (0 = auto from pincodes)');
  const transporterId = String(t.transporter_id || '').toUpperCase().trim();
  if (transporterId && !/^[0-9A-Z]{15}$/.test(transporterId)) missing.push('Transporter ID must be 15 characters (GSTIN / TRANSIN)');
  if (missing.length) throw new HttpError(422, 'Some details are missing for the E-Way Bill', { missing: [...new Set(missing)] });

  const totalValue = r2(itemList.reduce((s, i) => s + i.taxableAmount, 0));
  const tax = r2(itemList.reduce((s, i) => s + i._gst, 0));
  const totInv = r2(itemList.reduce((s, i) => s + i._total, 0));
  const docNo = clean(bills[0].invoice_no || 'PK' + String(bills[0].id).replace(/[^A-Za-z0-9]/g, '').slice(0, 10), 16).replace(/[^A-Za-z0-9/-]/g, '');
  itemList.forEach((i) => { delete i._gst; delete i._total; });

  return {
    supplyType: 'O', subSupplyType: '1', subSupplyDesc: '', docType: tax > 0 ? 'INV' : 'BIL', docNo, docDate: ddmmyyyy(bills[0].sale_date),
    fromGstin: gstin, fromTrdName: clean(client.business_name, 100), fromAddr1: clean(client.address, 120), fromAddr2: '', fromPlace: clean(client.place, 50),
    fromPincode: Number(client.pincode), actFromStateCode: fromState, fromStateCode: fromState,
    toGstin: pg || 'URP', toTrdName: clean(party.name, 100), toAddr1: clean(party.address, 120), toAddr2: '', toPlace: clean(party.place, 50),
    toPincode: Number(party.pincode), actToStateCode: toState, toStateCode: pg ? Number(pg.slice(0, 2)) : toState,
    transactionType: 1, otherValue: 0, totalValue,
    cgstValue: intra ? r2(tax / 2) : 0, sgstValue: intra ? r2(tax - r2(tax / 2)) : 0, igstValue: intra ? 0 : tax, cessValue: 0, cessNonAdvolValue: 0,
    totInvValue: totInv, transporterId, transporterName: clean(t.transporter_name, 100), transDocNo: '', transMode: '1', transDistance: String(km), transDocDate: '',
    vehicleNo: vehicle, vehicleType: 'R', itemList,
  };
}

async function credentials(sb, clientId) {
  const { data } = await sb.from('client_ewb_credentials').select('*').eq('client_id', clientId).maybeSingle();
  if (!data || !data.ewb_username || !data.ewb_password || !data.ewb_gstin) throw new HttpError(422, 'E-Way API login not set for this client', { missing: ['E-Way Bill API username / password / GSTIN (Admin → client → E-Way API)'] });
  return data;
}

export default handler(async (req, body) => {
  const caller = await getCaller(req);
  const sb = serviceClient();
  const cfg = await loadEwbConfig(sb);
  const ctx = await load(sb, caller, body.bill_ids);
  const ids = ctx.bills.map((b) => b.id);
  const live = cfg.mode === 'live';
  const modeLabel = live ? cfg.env : 'simulator';
  const call = async (action, payload) => (live ? nicCall(sb, await credentials(sb, ctx.client.id), action, payload, cfg) : simulate(action, payload));

  if (body.action === 'check' || body.action === 'generate') {
    if (ctx.bills.some((b) => b.eway_bill_no && b.eway_status !== 'CANCELLED')) throw new HttpError(409, 'E-Way Bill already generated for this invoice');
    const payload = buildPayload(ctx, body);
    if (body.action === 'check') { if (live) await credentials(sb, ctx.client.id); return { ok: true, mode: modeLabel, payload }; }
    const r = await call('GENEWAYBILL', payload);
    const patch = { eway_generated_by: displayOf(caller.profile), eway_bill_no: String(r.ewayBillNo), eway_date: r.ewayBillDate, eway_valid_upto: r.validUpto, eway_status: 'ACTIVE', eway_mode: modeLabel,
      vehicle_no: payload.vehicleNo, transporter_name: payload.transporterName || null, transporter_id: payload.transporterId || null, distance_km: Number(payload.transDistance) };
    const { error } = await sb.from('bills').update(patch).in('id', ids);
    if (error) throw new HttpError(500, `E-Way Bill ${r.ewayBillNo} generated but not saved: ${error.message}`);
    return { ok: true, ...patch, alert: r.alert || '' };
  }

  const b0 = ctx.bills[0];
  if (!b0.eway_bill_no || b0.eway_status === 'CANCELLED') throw new HttpError(409, 'No active E-Way Bill on this invoice');

  // v6: after an E-Way Bill exists only Vehicle No. and Transport ID may change — needs the "edit bills" permission
  if (['update_vehicle', 'update_transporter'].includes(body.action) && caller.profile.role !== 'admin') {
    const p = caller.profile, canEdit = p.can_edit_bills === undefined || p.can_edit_bills === null ? p.role === 'client' : !!p.can_edit_bills;
    if (!canEdit) throw new HttpError(403, 'Aapko bill edit karne ki permission nahi hai (Access → permissions)');
  }

  if (body.action === 'update_transporter') {
    const tid = String(body.transporter_id || '').toUpperCase().replace(/\s/g, '');
    if (!/^[0-9A-Z]{15}$/.test(tid)) throw new HttpError(422, 'Transport ID 15 characters ka hota hai (Transporter GSTIN / TRANSIN)', { missing: ['Valid Transport ID'] });
    const r = await call('UPDATETRANSPORTER', { ewbNo: Number(b0.eway_bill_no), transporterId: tid });
    const patch = { transporter_id: tid };
    if (body.transporter_name) patch.transporter_name = clean(body.transporter_name, 100);
    const { error } = await sb.from('bills').update(patch).in('id', ids);
    if (error) throw new HttpError(500, error.message);
    return { ok: true, ...patch, transUpdateDate: r.transUpdateDate };
  }

  if (body.action === 'update_vehicle') {
    const vehicle = String(body.vehicle_no || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!VEHICLE_RE.test(vehicle)) throw new HttpError(422, 'Vehicle number is not valid', { missing: ['Valid vehicle number'] });
    const reason = ['1', '2', '3', '4'].includes(String(body.reason_code)) ? String(body.reason_code) : '1';
    const fromState = stateOf(ctx.client);
    const r = await call('VEHEWB', { ewbNo: Number(b0.eway_bill_no), vehicleNo: vehicle, fromPlace: clean(ctx.client.place, 50), fromState, reasonCode: reason, reasonRem: clean(body.reason_remark || 'Vehicle changed', 50), transDocNo: '', transDocDate: '', transMode: '1', vehicleType: 'R', distance: b0.distance_km });
    const patch = { vehicle_no: vehicle, eway_valid_upto: r.validUpto || b0.eway_valid_upto };
    if (body.transporter_name) patch.transporter_name = clean(body.transporter_name, 100);
    const { error } = await sb.from('bills').update(patch).in('id', ids);
    if (error) throw new HttpError(500, error.message);
    return { ok: true, ...patch, vehUpdDate: r.vehUpdDate };
  }

  if (body.action === 'cancel') {
    const reason = ['1', '2', '3', '4'].includes(String(body.reason_code)) ? Number(body.reason_code) : 3;
    const r = await call('CANEWB', { ewbNo: Number(b0.eway_bill_no), cancelRsnCode: reason, cancelRmrk: clean(body.reason_remark || 'Cancelled', 50) });
    const { error } = await sb.from('bills').update({ eway_status: 'CANCELLED' }).in('id', ids);
    if (error) throw new HttpError(500, error.message);
    return { ok: true, eway_status: 'CANCELLED', cancelDate: r.cancelDate };
  }

  throw new HttpError(400, 'Unknown action');
});
