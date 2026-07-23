// Rule-based scenario suite. Pure pipeline (no Kafka/Postgres required).
// Each scenario proves the engine resolves an "emergent" situation from the brief.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from '../src/pipeline/index.js';
import { deduplicate } from '../src/pipeline/dedup.js';
import { buildPairs } from '../src/pipeline/pairing.js';
import { sessionize } from '../src/pipeline/sessionize.js';
import { SAMPLE_LOGS } from '../src/data/sampleLogs.js';

// helper: build a log on 2026-07-21 unless a full ISO is given
const L = (hms, tag, direction, gate, upn) => ({
  ts: hms.includes('T') ? hms : `2026-07-21T${hms}+00:00`,
  rfidTag: tag,
  direction,
  gate,
  upn,
});

// ---------------------------------------------------------------------------
// Scenario 1 - Duplicate reads (Edge Case 1)
// ---------------------------------------------------------------------------
test('S1: duplicate reads within window collapse to one event', () => {
  const logs = [
    L('08:00:01', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:00:02', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:00:03', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
  ];
  const { logs: clean, duplicatesRemoved } = deduplicate(logs);
  assert.equal(clean.length, 1);
  assert.equal(duplicatesRemoved, 2);
});

test('S1b: reads outside the window are NOT treated as duplicates', () => {
  const logs = [
    L('08:00:01', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:00:20', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'), // 19s later
  ];
  const { logs: clean } = deduplicate(logs);
  assert.equal(clean.length, 2);
});

// ---------------------------------------------------------------------------
// Scenario 2 - Missing RETURN (Edge Case 2)
// ---------------------------------------------------------------------------
test('S2: OUT with no RETURN stays OPEN and is reported outstanding', () => {
  const logs = [L('10:30:00', 'TAG0010', 'OUT', 'Gate A', 'UPN-B')];
  const pairs = buildPairs(logs);
  assert.equal(pairs[0].status, 'OPEN');

  const { outstanding } = runPipeline(logs);
  assert.equal(outstanding.length, 1);
  assert.equal(outstanding[0].assetName, 'Monitor Dell 27');
});

// ---------------------------------------------------------------------------
// Scenario 3 - Late join (Edge Case 3)
// ---------------------------------------------------------------------------
test('S3: asset joining after the gap threshold splits into its own activity', () => {
  const logs = [
    L('08:00:00', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:01:00', 'TAG0003', 'OUT', 'Gate A', 'UPN-A'),
    L('08:32:00', 'TAG0009', 'OUT', 'Gate A', 'UPN-A'), // 31 min later
  ];
  const clusters = sessionize(buildPairs(logs));
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].pairs.length, 2);
  assert.equal(clusters[1].pairs.length, 1);
});

test('S3b: asset joining within the gap stays in the same activity', () => {
  const logs = [
    L('08:00:00', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:10:00', 'TAG0003', 'OUT', 'Gate A', 'UPN-A'), // within 15 min
  ];
  const clusters = sessionize(buildPairs(logs));
  assert.equal(clusters.length, 1);
});

// ---------------------------------------------------------------------------
// Scenario 4 - Different gates (Edge Case 4)
// ---------------------------------------------------------------------------
test('S4: same time but different gates split into separate activities', () => {
  const logs = [
    L('08:00:00', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:01:00', 'TAG0003', 'OUT', 'Gate B', 'UPN-A'),
  ];
  const clusters = sessionize(buildPairs(logs));
  assert.equal(clusters.length, 2);
});

// ---------------------------------------------------------------------------
// Scenario 5 - Cross-day activity (Edge Case 5)
// ---------------------------------------------------------------------------
test('S5: OUT day1 + RETURN day2 pair up; activity dated by OUT day', () => {
  const logs = [
    L('2026-07-21T17:45:00+00:00', 'TAG0002', 'OUT', 'Gate A', 'UPN-C'),
    L('2026-07-22T08:15:00+00:00', 'TAG0002', 'RETURN', 'Gate A', 'UPN-C'),
  ];
  const pairs = buildPairs(logs);
  assert.equal(pairs[0].status, 'CLOSED');
  assert.ok(pairs[0].durationMin > 600); // spans overnight

  const { activities } = runPipeline(logs);
  assert.equal(activities[0].activityDate, '2026-07-21');
});

// ---------------------------------------------------------------------------
// Scenario 6 - Orphan RETURN (RETURN with no open OUT)
// ---------------------------------------------------------------------------
test('S6: RETURN without a prior OUT is flagged ORPHAN_RETURN, not a crash', () => {
  const logs = [L('09:00:00', 'TAG0005', 'RETURN', 'Gate A', 'UPN-A')];
  const { orphanReturns } = runPipeline(logs);
  assert.equal(orphanReturns.length, 1);
});

// ---------------------------------------------------------------------------
// Scenario 7 - Grouping isolates different UPNs (Group by UPN + Activity + date)
// ---------------------------------------------------------------------------
test('S7: same gate/time but different UPN produce separate activities', () => {
  const logs = [
    L('08:00:00', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:00:30', 'TAG0006', 'OUT', 'Gate A', 'UPN-B'),
  ];
  const { activities } = runPipeline(logs);
  assert.equal(activities.length, 2);
  assert.deepEqual(activities.map((a) => a.upn).sort(), ['UPN-A', 'UPN-B']);
});

// ---------------------------------------------------------------------------
// Scenario 8 - Type suggestion (category-driven rule)
// ---------------------------------------------------------------------------
test('S8: camera kit -> Rental, IT gear -> Internal Usage', () => {
  const { activities } = runPipeline(SAMPLE_LOGS);
  const cam = activities.find((a) => a.items.some((i) => i.assetName.includes('Camera Sony FX3')));
  const it = activities.find((a) => a.items.some((i) => i.assetName.includes('Laptop Dell XPS')));
  assert.equal(cam.typeSuggested, 'Rental');
  assert.equal(it.typeSuggested, 'Internal Usage');
  assert.ok(cam.confidence > 0.5 && cam.confidence <= 1);
});

// ---------------------------------------------------------------------------
// Scenario 9 - Mixed box: many assets, mixed states (see Docs/07-Exception-Handling.md)
// duplicate + OUT + RETURN + orphan + missing, all in one batch, must not crash
// and must classify each correctly.
// ---------------------------------------------------------------------------
test('S9: complex mixed batch resolves every item into a defined bucket', () => {
  const logs = [
    // a normal borrow+return
    L('08:00:00', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'),
    L('08:00:01', 'TAG0001', 'OUT', 'Gate A', 'UPN-A'), // duplicate
    L('12:00:00', 'TAG0001', 'RETURN', 'Gate A', 'UPN-A'),
    // an item that never returns
    L('09:00:00', 'TAG0010', 'OUT', 'Gate A', 'UPN-B'),
    // an orphan return
    L('10:00:00', 'TAG0008', 'RETURN', 'Gate B', 'UPN-C'),
  ];
  const r = runPipeline(logs);
  assert.equal(r.stats.duplicatesRemoved, 1);
  assert.ok(r.activities.length >= 1);               // closed borrow -> activity
  assert.equal(r.outstanding.length, 1);             // TAG0010 open
  assert.equal(r.orphanReturns.length, 1);           // TAG0008 orphan
});
