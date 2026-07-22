// Link a movement cluster to a business Purpose Event by (upn + date).
// If matched, the activity type comes from the event (source=EVENT, high
// confidence). Otherwise fall back to rule-based suggestType (source=RULE).

import { suggestType } from './suggestType.js';

const EVENT_CONFIDENCE = 0.98;

export function classifyCluster(cluster, upn, date, events = []) {
  const ev = events.find((e) => e.upn === upn && e.date === date);
  if (ev) {
    return {
      type: ev.type,
      confidence: EVENT_CONFIDENCE,
      scores: { [ev.type]: EVENT_CONFIDENCE },
      typeSource: 'EVENT',
      linkedEventId: ev.id,
      linkedEventRef: ev.ref,
    };
  }
  const { type, confidence, scores } = suggestType(cluster);
  return { type, confidence, scores, typeSource: 'RULE', linkedEventId: null, linkedEventRef: null };
}
