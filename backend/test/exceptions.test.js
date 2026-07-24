// Movement-exception detection and purpose-event linking — the branches of
// pairing.js / linkPurpose.js not exercised by the scenario suite.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPairs, detectExceptions } from '../src/pipeline/pairing.js';
import { classifyCluster } from '../src/pipeline/linkPurpose.js';
import { runPipeline } from '../src/pipeline/index.js';

const L = (hms, tag, direction, gate = 'Gate A', upn = 'UPN-A') => ({
  ts: `2026-07-21T${hms}+00:00`,
  rfidTag: tag,
  direction,
  gate,
  upn,
});

describe('pairing', () => {
  test('IN reads are independent stock-ins and never open a pair', () => {
    const pairs = buildPairs([L('08:00:00', 'TAG0001', 'IN'), L('08:05:00', 'TAG0001', 'UNKNOWN_DIR')]);
    assert.deepEqual(pairs, []);
  });

  test('an unregistered tag pairs under a placeholder Unknown asset', () => {
    const [pair] = buildPairs([L('08:00:00', 'TAGX999', 'OUT')]);
    assert.deepEqual(pair.asset, { name: 'TAGX999', category: 'Unknown' });
    assert.equal(pair.status, 'OPEN');
  });

  test('a RETURN closes only the tag it belongs to', () => {
    const pairs = buildPairs([
      L('08:00:00', 'TAG0001', 'OUT'),
      L('08:01:00', 'TAG0002', 'OUT'),
      L('09:00:00', 'TAG0001', 'RETURN', 'Gate B'),
    ]);
    const [first, second] = pairs;
    assert.equal(first.status, 'CLOSED');
    assert.equal(first.returnGate, 'Gate B');
    assert.equal(first.durationMin, 60);
    assert.equal(second.status, 'OPEN');
  });
});

describe('detectExceptions', () => {
  const detect = (logs) => detectExceptions(logs, buildPairs(logs));

  test('reports an unknown tag once, even across several reads', () => {
    const ex = detect([
      L('08:00:00', 'TAGX999', 'OUT'),
      L('09:00:00', 'TAGX999', 'RETURN'),
      L('10:00:00', 'TAGX998', 'OUT'),
    ]);
    assert.deepEqual(ex.filter((e) => e.type === 'UNKNOWN_TAG').map((e) => e.rfidTag), ['TAGX999', 'TAGX998']);
  });

  test('an IN read of an unknown tag is not an exception', () => {
    assert.deepEqual(detect([L('08:00:00', 'TAGX999', 'IN')]), []);
  });

  test('flags an OUT while the asset is still out, but not after it returned', () => {
    const doubleOut = detect([
      L('08:00:00', 'TAG0001', 'OUT'),
      L('09:00:00', 'TAG0001', 'OUT'),
    ]);
    assert.deepEqual(doubleOut.map((e) => e.type), ['DOUBLE_OUT']);
    assert.equal(doubleOut[0].assetName, 'Camera Sony FX3');
    assert.equal(doubleOut[0].ts, '2026-07-21T09:00:00+00:00');

    const clean = detect([
      L('08:00:00', 'TAG0001', 'OUT'),
      L('09:00:00', 'TAG0001', 'RETURN'),
      L('10:00:00', 'TAG0001', 'OUT'),
    ]);
    assert.deepEqual(clean, []);
  });

  test('an orphan RETURN carries the asset reference and gate', () => {
    const [ex] = detect([L('09:00:00', 'TAG0008', 'RETURN', 'Gate B')]);
    assert.equal(ex.type, 'ORPHAN_RETURN');
    assert.equal(ex.assetRef, 'A008');
    assert.equal(ex.gate, 'Gate B');
  });

  test('a custom asset master overrides the built-in one', () => {
    const logs = [L('08:00:00', 'TAG0001', 'OUT')];
    const ex = detectExceptions(logs, buildPairs(logs, {}), {});
    assert.deepEqual(ex.map((e) => e.type), ['UNKNOWN_TAG']);
  });
});

describe('classifyCluster', () => {
  const cluster = { pairs: [{ asset: { category: 'IT' }, durationMin: 30 }] };
  const events = [{ id: 'EV-1', type: 'Rental', upn: 'UPN-A', date: '2026-07-21', ref: 'SO-1' }];

  test('a matching purpose event overrides the rule-based suggestion', () => {
    const r = classifyCluster(cluster, 'UPN-A', '2026-07-21', events);
    assert.deepEqual(r, {
      type: 'Rental',
      confidence: 0.98,
      scores: { Rental: 0.98 },
      typeSource: 'EVENT',
      linkedEventId: 'EV-1',
      linkedEventRef: 'SO-1',
    });
  });

  test('a different upn or date falls back to the rule engine', () => {
    for (const args of [['UPN-B', '2026-07-21'], ['UPN-A', '2026-07-22']]) {
      const r = classifyCluster(cluster, ...args, events);
      assert.equal(r.typeSource, 'RULE');
      assert.equal(r.type, 'Internal Usage');
      assert.equal(r.linkedEventId, null);
    }
  });

  test('runPipeline threads the linked event onto the activity', () => {
    const { activities } = runPipeline([L('08:00:00', 'TAG0006', 'OUT')], events);
    assert.equal(activities[0].typeSource, 'EVENT');
    assert.equal(activities[0].linkedEventRef, 'SO-1');
    assert.equal(activities[0].id, 'ACT-2026-07-21-UPN-A-080000');
  });
});
