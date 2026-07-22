// Anomaly logs to demo the exception panel. Generated FRESH each call (unique
// timestamps + a unique unknown tag) so every click produces new, unresolved
// exceptions — otherwise fixed timestamps get deduped by ingest_key and nothing
// new shows up. Each anomaly is self-contained (detectable on its own):
//   - DOUBLE_OUT   : TAG0006 goes OUT, then OUT again while still out
//   - UNKNOWN_TAG  : a unique TAGX#### not in the asset master
//   - ORPHAN_RETURN: TAG0004 RETURN with no matching open OUT
export function generateAnomalyLogs() {
  const base = new Date();
  const iso = (addSec) => new Date(base.getTime() + addSec * 1000).toISOString();
  const unknownTag = 'TAGX' + Math.floor(1000 + Math.random() * 9000);
  return [
    { ts: iso(0),  rfidTag: 'TAG0006',   direction: 'OUT',    gate: 'Gate A', upn: '100000000002' },
    { ts: iso(10), rfidTag: 'TAG0006',   direction: 'OUT',    gate: 'Gate A', upn: '100000000002' }, // double-out
    { ts: iso(20), rfidTag: unknownTag,  direction: 'OUT',    gate: 'Gate A', upn: '100000000009' }, // unknown tag
    { ts: iso(30), rfidTag: 'TAG0004',   direction: 'RETURN', gate: 'Gate A', upn: '100000000001' }, // orphan return
  ];
}
