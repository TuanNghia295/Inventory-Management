// Orchestrates the grouping pipeline: B2 -> B3 -> B4 -> B5 -> draft activities.

import { deduplicate } from './dedup.js';
import { buildPairs } from './pairing.js';
import { sessionize } from './sessionize.js';
import { suggestType } from './suggestType.js';

export function runPipeline(rawLogs) {
  const { logs, duplicatesRemoved } = deduplicate(rawLogs);
  const pairs = buildPairs(logs);
  const clusters = sessionize(pairs);

  const activities = clusters.map((cluster, i) => {
    const { type, confidence, scores } = suggestType(cluster);
    const date = cluster.pairs[0].outTs.slice(0, 10);
    return {
      id: `ACT-${date}-${i + 1}`,
      activityDate: date,
      upn: cluster.pairs[0].upn,
      gate: cluster.pairs[0].outGate,
      typeSuggested: type,
      typeConfirmed: null,
      confidence,
      scores,
      status: 'PENDING_REVIEW',
      items: cluster.pairs.map((p) => ({
        assetId: p.asset.assetId,
        assetName: p.asset.name,
        category: p.asset.category,
        outTs: p.outTs,
        returnTs: p.returnTs,
        durationMin: p.durationMin,
        pairStatus: p.status,
      })),
    };
  });

  // Edge Case 2: OPEN pairs = assets out without a return.
  const outstanding = pairs
    .filter((p) => p.status === 'OPEN')
    .map((p) => ({
      assetId: p.asset.assetId,
      assetName: p.asset.name,
      outTs: p.outTs,
      gate: p.outGate,
      upn: p.upn,
    }));

  const orphanReturns = pairs
    .filter((p) => p.status === 'ORPHAN_RETURN')
    .map((p) => ({ assetName: p.asset.name, returnTs: p.returnTs }));

  return { activities, outstanding, orphanReturns, stats: { duplicatesRemoved, pairs: pairs.length } };
}
