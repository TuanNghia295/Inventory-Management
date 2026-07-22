// Orchestrates the grouping pipeline: B2 -> B3 -> B4 -> B5 -> draft activities.

import { deduplicate } from './dedup.js';
import { buildPairs, detectExceptions } from './pairing.js';
import { sessionize } from './sessionize.js';
import { classifyCluster } from './linkPurpose.js';

export function runPipeline(rawLogs, purposeEvents = [], assetByTag) {
  const { logs, duplicatesRemoved } = deduplicate(rawLogs);
  const pairs = buildPairs(logs, assetByTag);
  const exceptions = detectExceptions(logs, pairs, assetByTag);
  const clusters = sessionize(pairs);

  const activities = clusters.map((cluster) => {
    const date = cluster.pairs[0].outTs.slice(0, 10);
    const upn = cluster.pairs[0].upn;
    const { type, confidence, scores, typeSource, linkedEventId, linkedEventRef } =
      classifyCluster(cluster, upn, date, purposeEvents);
    // Content-based id (date + UPN + session start time), NOT positional index.
    // Keeps confirm/reject attached to the SAME logical cluster across regroups,
    // instead of leaking a prior status onto whatever lands at index N.
    const startHms = cluster.pairs[0].outTs.slice(11, 19).replace(/:/g, '');
    return {
      id: `ACT-${date}-${upn}-${startHms}`,
      activityDate: date,
      upn,
      gate: cluster.pairs[0].outGate,
      typeSuggested: type,
      typeConfirmed: null,
      confidence,
      scores,
      typeSource,
      linkedEventId,
      linkedEventRef,
      status: 'PENDING_REVIEW',
      items: cluster.pairs.map((p) => ({
        assetId: p.asset.assetId,
        assetName: p.asset.name,
        category: p.asset.category,
        outTs: p.outTs,
        outGate: p.outGate,
        returnTs: p.returnTs,
        returnGate: p.returnGate,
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

  return {
    activities, outstanding, orphanReturns, exceptions,
    stats: { duplicatesRemoved, pairs: pairs.length, exceptions: exceptions.length },
  };
}
