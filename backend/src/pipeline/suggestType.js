// B5 - Suggest Activity Type + Confidence (rule-based scoring + softmax)

import { ACTIVITY_TYPES } from '../data/assets.js';

// Category affinity weights per activity type.
const CATEGORY_AFFINITY = {
  Rental: { Camera: 3, Lighting: 3, Audio: 2, Accessory: 2, IT: 0 },
  Training: { Camera: 1, Audio: 2, Accessory: 2, IT: 2, Lighting: 1 },
  'Internal Usage': { IT: 3, Audio: 1, Accessory: 1, Camera: 0, Lighting: 0 },
  Maintenance: { IT: 1, Camera: 1, Lighting: 1, Audio: 1, Accessory: 1 },
  Other: {},
};

const BASE = 0.5; // small prior so Other never goes to zero everywhere

export function suggestType(cluster) {
  const categories = cluster.pairs.map((p) => p.asset.category);

  const scores = {};
  for (const type of ACTIVITY_TYPES) {
    let s = BASE;
    const aff = CATEGORY_AFFINITY[type] || {};
    for (const c of categories) s += aff[c] || 0;
    // Duration signal: long borrow leans Rental, short leans Internal/Training.
    const avgDur = avgDuration(cluster.pairs);
    if (avgDur !== null) {
      if (type === 'Rental' && avgDur >= 240) s += 2;
      if ((type === 'Internal Usage' || type === 'Training') && avgDur < 240) s += 1;
    }
    scores[type] = s;
  }

  const probs = softmax(scores);
  let best = ACTIVITY_TYPES[0];
  for (const t of ACTIVITY_TYPES) if (probs[t] > probs[best]) best = t;

  return { type: best, confidence: +probs[best].toFixed(2), scores: probs };
}

function avgDuration(pairs) {
  const ds = pairs.map((p) => p.durationMin).filter((d) => d != null);
  if (!ds.length) return null;
  return ds.reduce((a, b) => a + b, 0) / ds.length;
}

function softmax(scores) {
  const entries = Object.entries(scores);
  const max = Math.max(...entries.map(([, v]) => v));
  const exps = entries.map(([k, v]) => [k, Math.exp(v - max)]);
  const sum = exps.reduce((a, [, v]) => a + v, 0);
  return Object.fromEntries(exps.map(([k, v]) => [k, v / sum]));
}
