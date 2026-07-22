// B3 - Pairing OUT <-> RETURN (distinguish independent IN)
// OUT opens a movement pair; RETURN closes the asset's open pair;
// IN is an independent stock-in; RETURN with no open OUT is an orphan.

import { ASSET_BY_TAG } from '../data/assets.js';

export function buildPairs(logs) {
  const open = new Map(); // rfidTag -> pair
  const pairs = [];
  let seq = 1;

  for (const log of [...logs].sort((a, b) => new Date(a.ts) - new Date(b.ts))) {
    const asset = ASSET_BY_TAG[log.rfidTag] || { name: log.rfidTag, category: 'Unknown' };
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
          pair.durationMin = Math.round((new Date(log.ts) - new Date(pair.outTs)) / 60000);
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
