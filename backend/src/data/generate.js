// Generates randomized movement-log batches so the demo can create fresh
// "activities to review" on demand. Each batch = N scenarios, each scenario is
// one UPN taking a random subset of assets OUT at a gate, mostly returned later.

import { ASSETS } from './assets.js';

const GATES = ['Gate A', 'Gate B'];
const EVENT_TYPES = ['Rental', 'Training', 'Maintenance', 'Internal Usage'];
const EVENT_PREFIX = { Rental: 'SO', Training: 'TR', Maintenance: 'MT', 'Internal Usage': 'IU' };

function randomUPN() {
  // 12-digit UPN (mã định danh 12 số)
  return String(Math.floor(1e11 + Math.random() * 9e11));
}

const pad = (n) => String(n).padStart(2, '0');
function iso(base, addSec) {
  const d = new Date(base.getTime() + addSec * 1000);
  return d.toISOString();
}

export function generateLogs(nActivities = 3) {
  const n = Math.max(1, Math.min(nActivities, 4)); // cap to keep assets unique
  const pool = [...ASSETS].sort(() => Math.random() - 0.5);
  const logs = [];
  const events = [];
  const base = new Date(); // now -> unique timestamps across calls

  let cursor = 0;
  for (let i = 0; i < n && cursor < pool.length; i++) {
    const upn = randomUPN();
    const gate = GATES[Math.floor(Math.random() * GATES.length)];
    const size = 2 + Math.floor(Math.random() * 3); // 2..4 assets
    const group = pool.slice(cursor, cursor + size);
    cursor += size;
    if (group.length === 0) break;

    // Space scenarios > 15 min apart so they don't merge into one activity.
    const outBase = new Date(base.getTime() + i * 20 * 60 * 1000);
    const date = outBase.toISOString().slice(0, 10);
    group.forEach((a, k) => {
      logs.push({ ts: iso(outBase, k * 5), rfidTag: a.rfidTag, direction: 'OUT', gate, upn });
    });
    // 75% of scenarios return later the same run; the rest stay outstanding.
    if (Math.random() < 0.75) {
      const retBase = new Date(outBase.getTime() + (60 + Math.random() * 120) * 60 * 1000);
      group.forEach((a, k) => {
        logs.push({ ts: iso(retBase, k * 5), rfidTag: a.rfidTag, direction: 'RETURN', gate, upn });
      });
    }

    // ~65% of scenarios have a linked business Purpose Event (type=EVENT);
    // the rest fall back to rule-based suggestion (type=RULE) for the demo.
    if (Math.random() < 0.65) {
      const type = EVENT_TYPES[Math.floor(Math.random() * EVENT_TYPES.length)];
      const num = 1000 + Math.floor(Math.random() * 9000);
      // qty = số asset trong nhóm; ~20% cố tình lệch +1 để demo đối soát THIẾU.
      const qty = group.length + (Math.random() < 0.2 ? 1 : 0);
      events.push({ id: `EV-${EVENT_PREFIX[type]}-${num}`, type, upn, date, ref: `${EVENT_PREFIX[type]}-${num}`, note: `${type} — auto demo`, qty });
    }
  }
  return { logs, events };
}
