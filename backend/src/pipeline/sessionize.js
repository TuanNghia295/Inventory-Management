// B4 - Sessionization / Clustering
// Group movement pairs into activities by OUT-time proximity, gate and UPN.
// (Edge Case 3 Late-join: gap > threshold -> new cluster.
//  Edge Case 4 Different gates: different gate -> new cluster.)

import { byTimeAsc, diffMinutes } from '../utils/time.js';

export const GAP_THRESHOLD_MIN = 15;

export function sessionize(pairs, gapMin = GAP_THRESHOLD_MIN) {
  // Only pairs that have an OUT participate in OUT-based clustering.
  const outPairs = pairs
    .filter((p) => p.outTs)
    .sort(byTimeAsc('outTs'));

  const clusters = [];
  let current = null;

  for (const p of outPairs) {
    if (!current) {
      current = newCluster(p);
      continue;
    }
    const last = current.pairs[current.pairs.length - 1];
    const gap = diffMinutes(last.outTs, p.outTs);
    const sameContext = p.outGate === last.outGate && p.upn === last.upn;
    if (gap <= gapMin && sameContext) {
      current.pairs.push(p);
    } else {
      clusters.push(current);
      current = newCluster(p);
    }
  }
  if (current) clusters.push(current);

  return clusters;
}

function newCluster(pair) {
  return { pairs: [pair] };
}
