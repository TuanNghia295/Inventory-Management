// B3 - Pairing OUT <-> RETURN (distinguish independent IN)
// OUT opens a movement pair; RETURN closes the asset's open pair;
// IN is an independent stock-in; RETURN with no open OUT is an orphan.

import { ASSET_BY_TAG } from '../data/assets.js';
import { diffMinutes, sortByTime } from '../utils/time.js';

const exception = (type, { rfidTag, asset, upn, gate, ts, detail }) => ({
  type,
  rfidTag,
  assetRef: asset?.assetId ?? null,
  assetName: asset?.name ?? rfidTag,
  upn: upn ?? null,
  gate,
  ts,
  detail,
});

export function buildPairs(logs, assetByTag = ASSET_BY_TAG) {
  const open = new Map(); // rfidTag -> pair
  const pairs = [];
  let seq = 1;

  for (const log of sortByTime(logs)) {
    const asset = assetByTag[log.rfidTag] || { name: log.rfidTag, category: 'Unknown' };
    switch (log.direction) {
      case 'OUT': {
        const pair = {
          id: `P${seq++}`,
          rfidTag: log.rfidTag,
          asset,
          upn: log.upn,
          outTs: log.ts,
          outGate: log.gate,
          returnTs: null,
          returnGate: null,
          durationMin: null,
          status: 'OPEN',
        };
        open.set(log.rfidTag, pair);
        pairs.push(pair);
        break;
      }
      case 'RETURN': {
        const pair = open.get(log.rfidTag);
        if (pair) {
          pair.returnTs = log.ts;
          pair.returnGate = log.gate;
          pair.durationMin = Math.round(diffMinutes(pair.outTs, log.ts));
          pair.status = 'CLOSED';
          open.delete(log.rfidTag);
        } else {
          pairs.push({
            id: `P${seq++}`,
            rfidTag: log.rfidTag,
            asset,
            upn: log.upn,
            outTs: null,
            outGate: null,
            returnTs: log.ts,
            returnGate: log.gate,
            durationMin: null,
            status: 'ORPHAN_RETURN',
          });
        }
        break;
      }
      case 'IN':
      default:
        // independent stock-in: not part of an OUT/RETURN cycle
        break;
    }
  }

  // any pair still OPEN = missing RETURN (Edge Case 2)
  return pairs;
}

// Detect movement exceptions from raw (deduped) logs + built pairs.
// - UNKNOWN_TAG : read of a tag not in the asset master
// - ORPHAN_RETURN: RETURN with no prior OUT
// - DOUBLE_OUT  : a tag with >1 concurrently OPEN OUT (out while already out)
export function detectExceptions(logs, pairs, assetByTag = ASSET_BY_TAG) {
  const ex = [];

  const seenUnknown = new Set();
  for (const log of logs) {
    if ((log.direction === 'OUT' || log.direction === 'RETURN') &&
        !assetByTag[log.rfidTag] && !seenUnknown.has(log.rfidTag)) {
      seenUnknown.add(log.rfidTag);
      ex.push(exception('UNKNOWN_TAG', {
        rfidTag: log.rfidTag, upn: log.upn, gate: log.gate, ts: log.ts,
        detail: `Thẻ ${log.rfidTag} không có trong danh mục asset`,
      }));
    }
  }

  for (const p of pairs) {
    if (p.status === 'ORPHAN_RETURN') {
      ex.push(exception('ORPHAN_RETURN', {
        rfidTag: p.rfidTag, asset: p.asset, upn: p.upn, gate: p.returnGate, ts: p.returnTs,
        detail: 'RETURN nhưng không có OUT trước đó',
      }));
    }
  }

  // DOUBLE_OUT: walk each tag chronologically; an OUT while already "out"
  // (previous OUT not yet closed by a RETURN) is a double-out.
  const openCount = new Map();
  for (const log of sortByTime(logs)) {
    if (log.direction === 'OUT') {
      const n = openCount.get(log.rfidTag) || 0;
      if (n >= 1) {
        const asset = assetByTag[log.rfidTag] || { name: log.rfidTag };
        ex.push(exception('DOUBLE_OUT', {
          rfidTag: log.rfidTag, asset, upn: log.upn, gate: log.gate, ts: log.ts,
          detail: 'OUT khi asset đang ở ngoài (chưa RETURN)',
        }));
      }
      openCount.set(log.rfidTag, n + 1);
    } else if (log.direction === 'RETURN') {
      const n = openCount.get(log.rfidTag) || 0;
      if (n > 0) openCount.set(log.rfidTag, n - 1);
    }
  }

  return ex;
}
