// B2 - Deduplication (Edge Case 1: duplicate reads)
// Same (rfidTag, gate, direction) within WINDOW_MS collapses to one event.

import { byTimeAsc, sortByTime } from '../utils/time.js';

export const DEDUP_WINDOW_MS = 5000;

export function deduplicate(logs, windowMs = DEDUP_WINDOW_MS) {
  const sorted = [...logs].sort((a, b) => {
    const k = (a.rfidTag + a.gate + a.direction).localeCompare(b.rfidTag + b.gate + b.direction);
    return k !== 0 ? k : byTimeAsc()(a, b);
  });

  const kept = [];
  let prev = null;
  let removed = 0;

  for (const log of sorted) {
    const sameKey =
      prev &&
      prev.rfidTag === log.rfidTag &&
      prev.gate === log.gate &&
      prev.direction === log.direction;
    if (sameKey && new Date(log.ts) - new Date(prev.ts) <= windowMs) {
      removed += 1; // duplicate -> drop
      continue;
    }
    kept.push(log);
    prev = log;
  }

  return { logs: sortByTime(kept), duplicatesRemoved: removed };
}
