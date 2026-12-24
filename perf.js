/* =====================================================================
   Pree Khata — perf.js  (v7 speed layer, loaded right after branding.js)
   config.js is not changed — this file wraps a few of its functions:
   • Shop data cache: items, parties and godowns are kept in memory for the session.
     PK.loadClientData() re-uses them and only reads Supabase again when
       – something was WRITTEN (any insert / update / delete / business function / API change),
       – a bill changed on another device (realtime), or
       – the copy is older than 60 seconds.
     Two calls at the same moment share one request.
   • PK.cache.dirty()  → mark the copy old (next read fetches)   ·  PK.cache.info() → debug
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK.sb) return;                       // Supabase key missing → config.js shows its own message
  const TTL = 60000;
  const C = { cid: null, ver: 0, loadedVer: -1, at: 0, data: null, inflight: null, inflightVer: -1, hits: 0, loads: 0 };
  const DATA_TABLES = new Set(['items', 'parties', 'warehouses', 'bills', 'payments']);
  // business functions that only READ (everything else counts as a write)
  const READ_RPC = new Set(['pk_next_invoice', 'pk_session_ping', 'pk_session_register', 'pk_session_end', 'pk_bill_perm', 'is_admin', 'my_client_id', 'my_role', 'pk_my_plan']);
  // API routes that never change shop data
  const READ_API = new Set(['ai-chat', 'transcribe', 'security', 'health', 'signup', 'bill-pdf']);

  const dirty = (why) => { C.ver++; C.why = why; };
  PK.cache = {
    dirty: () => dirty('manual'),
    info: () => ({ shop: C.cid, fresh: C.loadedVer === C.ver && Date.now() - C.at < TTL, ageMs: C.at ? Date.now() - C.at : null, hits: C.hits, loads: C.loads, lastWrite: C.why || null }),
  };

  /* ---------- 1. Notice every write made through the Supabase client ---------- */
  const sb = PK.sb;
  const origFrom = sb.from.bind(sb);
  sb.from = (table) => {
    const qb = origFrom(table);
    const watch = DATA_TABLES.has(table) || table === 'app_settings';
    if (watch) {
      for (const m of ['insert', 'update', 'upsert', 'delete']) {
        if (typeof qb[m] !== 'function') continue;
        const f = qb[m].bind(qb);
        qb[m] = (...a) => { if (table === 'app_settings') { if (PK.brandDirty) PK.brandDirty(); } else dirty(`${m} ${table}`); return f(...a); };
      }
    }
    return qb;
  };
  const origRpc = sb.rpc.bind(sb);
  sb.rpc = (fn, ...a) => { if (!READ_RPC.has(fn)) dirty(`rpc ${fn}`); return origRpc(fn, ...a); };

  const origApi = PK.api;
  PK.api = async (name, body) => {
    try { return await origApi(name, body); }
    finally { if (!READ_API.has(name) && !(name === 'admin' && body && /^ai_/.test(String(body.action || '')))) dirty(`api ${name}`); }   // v26: AI Setup keys never change shop data
  };

  /* ---------- 2. Cached loadClientData ---------- */
  const origLoad = PK.loadClientData;
  const apply = (d) => { PK.state.warehouses = d.w; PK.state.items = d.i; PK.state.parties = d.p; };
  PK.loadClientData = async (opts = {}) => {
    const id = PK.state.clientId;
    if (!id) { C.cid = null; return origLoad(); }
    const key = String(id);
    const fresh = C.cid === key && C.data && C.loadedVer === C.ver && Date.now() - C.at < TTL;
    if (fresh && !opts.force) { C.hits++; apply(C.data); return; }
    if (C.inflight && C.inflightKey === key && C.inflightVer === C.ver) { await C.inflight; if (C.cid === key && C.data) apply(C.data); return; }
    const v = C.ver;
    C.inflightKey = key; C.inflightVer = v;
    C.inflight = (async () => {
      C.loads++;
      await origLoad();
      if (String(PK.state.clientId) !== key) return;            // shop changed while loading
      C.cid = key; C.at = Date.now(); C.data = { w: PK.state.warehouses, i: PK.state.items, p: PK.state.parties };
      C.loadedVer = v;                                           // a write during the load keeps it "old"
    })();
    try { await C.inflight; } finally { if (C.inflightVer === v) C.inflight = null; }
  };

  /**
   * After ONE known write (a sale or a payment) only the rows it touched are read again
   * (the sold items + the party) instead of the whole shop. v0 = PK.cache.ver() taken just before the write.
   * Falls back to a full reload when anything else changed in between.
   */
  PK.cache.ver = () => C.ver;
  PK.cache.refreshRows = async (v0, { items = [], parties = [] } = {}, writes = 1) => {
    const id = PK.state.clientId, key = String(id || '');
    const ok = id && C.data && C.cid === key && C.loadedVer === v0 && C.ver === v0 + writes;
    if (!ok) return PK.loadClientData();
    const v = C.ver;
    try {
      const ids = [...new Set(items.map(String).filter(Boolean))], names = [...new Set(parties.filter(Boolean))];
      const [ir, pr] = await Promise.all([
        ids.length ? PK.db.run(origFrom('items').select('*').eq('client_id', id).in('id', ids)) : [],
        names.length ? PK.db.run(origFrom('parties').select('*').eq('client_id', id).in('name', names)) : [],
      ]);
      if (C.ver !== v || String(PK.state.clientId) !== key) return PK.loadClientData();
      const merge = (list, rows) => { const by = new Map(rows.map((r) => [String(r.id), r])); const out = list.map((x) => by.get(String(x.id)) || x); for (const r of rows) if (!list.some((x) => String(x.id) === String(r.id))) out.push(r); return out; };
      const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''));
      C.data = { w: C.data.w, i: merge(C.data.i, ir).sort(byName), p: merge(C.data.p, pr).sort(byName) };
      C.loadedVer = v; C.hits++;
      apply(C.data);
    } catch (e) { return PK.loadClientData({ force: true }); }
  };

  /* ---------- 3. Bills changed on another phone / laptop → mark old (realtime, optional) ---------- */
  let ch = null, chFor = null;
  PK.on('client:changed', (c) => {
    const id = c ? String(c.id) : null;
    if (id === chFor) return;
    if (ch) { try { sb.removeChannel(ch); } catch (e) { /* ignore */ } ch = null; }
    chFor = id;
    if (!id || typeof sb.channel !== 'function') return;
    try {
      ch = sb.channel('pk-cache-' + id)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bills', filter: `client_id=eq.${id}` }, () => dirty('realtime bills'))
        .subscribe();
    } catch (e) { ch = null; }
  });
  // coming back to the tab after a while → next read refreshes
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && C.at && Date.now() - C.at > TTL / 2) dirty('tab visible'); });
})(window.PK);
