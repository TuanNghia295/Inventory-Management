// Unit tests for the demo data generators (src/data/generate.js, anomaly.js).
// Math.random is stubbed where a deterministic branch is needed.

import { test, describe, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateLogs } from '../src/data/generate.js';
import { generateAnomalyLogs } from '../src/data/anomaly.js';
import { ASSETS, ASSET_BY_TAG } from '../src/data/assets.js';
import { runPipeline } from '../src/pipeline/index.js';

// Replace Math.random with a fixed cycle so branch coverage is deterministic.
function stubRandom(values) {
  let i = 0;
  mock.method(Math, 'random', () => values[i++ % values.length]);
}

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

const upnsOf = (logs) => [...new Set(logs.map((l) => l.upn))];

describe('generateLogs', () => {
  test('clamps the scenario count to 1..4', () => {
    assert.equal(upnsOf(generateLogs(0).logs).length, 1);
    assert.equal(upnsOf(generateLogs(-5).logs).length, 1);
    assert.ok(upnsOf(generateLogs(99).logs).length <= 4);
  });

  test('emits only known tags, valid directions and 12-digit UPNs', () => {
    const { logs } = generateLogs(4);
    assert.ok(logs.length > 0);
    for (const l of logs) {
      assert.ok(ASSET_BY_TAG[l.rfidTag], `unknown tag ${l.rfidTag}`);
      assert.ok(['OUT', 'RETURN'].includes(l.direction));
      assert.match(l.upn, /^\d{12}$/);
      assert.ok(['Gate A', 'Gate B'].includes(l.gate));
      assert.equal(new Date(l.ts).toISOString(), l.ts);
    }
  });

  test('no asset is reused across scenarios', () => {
    const { logs } = generateLogs(4);
    const tagsPerUpn = new Map();
    for (const l of logs) {
      if (!tagsPerUpn.has(l.upn)) tagsPerUpn.set(l.upn, new Set());
      tagsPerUpn.get(l.upn).add(l.rfidTag);
    }
    const all = [...tagsPerUpn.values()].flatMap((s) => [...s]);
    assert.equal(all.length, new Set(all).size);
    assert.ok(all.length <= ASSETS.length);
  });

  test('scenarios are spaced far enough apart to stay separate activities', () => {
    const { logs } = generateLogs(4);
    const { activities } = runPipeline(logs);
    assert.equal(activities.length, upnsOf(logs).length);
  });

  test('a returned scenario pairs every OUT with a later RETURN', () => {
    stubRandom([0.1]); // < 0.75 -> returns; < 0.65 -> purpose event
    const { logs, events } = generateLogs(1);
    const outs = logs.filter((l) => l.direction === 'OUT');
    const returns = logs.filter((l) => l.direction === 'RETURN');

    assert.equal(outs.length, returns.length);
    for (const out of outs) {
      const ret = returns.find((r) => r.rfidTag === out.rfidTag);
      assert.ok(new Date(ret.ts) > new Date(out.ts));
    }
    const { outstanding } = runPipeline(logs);
    assert.equal(outstanding.length, 0);
    assert.equal(events.length, 1);
  });

  test('an unreturned scenario leaves every asset outstanding and unlinked', () => {
    stubRandom([0.9]); // > 0.75 -> no returns; > 0.65 -> no purpose event
    const { logs, events } = generateLogs(1);

    assert.equal(logs.filter((l) => l.direction === 'RETURN').length, 0);
    assert.equal(events.length, 0);
    const { outstanding, activities } = runPipeline(logs);
    assert.equal(outstanding.length, logs.length);
    assert.equal(activities[0].typeSource, 'RULE');
  });

  test('a generated purpose event links its cluster by (upn + date)', () => {
    stubRandom([0.1]);
    const { logs, events } = generateLogs(1);
    const ev = events[0];

    assert.match(ev.id, /^EV-(SO|TR|MT|IU)-\d{4}$/);
    assert.equal(ev.ref, ev.id.slice(3));
    assert.ok(ev.qty >= new Set(logs.map((l) => l.rfidTag)).size);

    const { activities } = runPipeline(logs, events);
    assert.equal(activities[0].typeSource, 'EVENT');
    assert.equal(activities[0].linkedEventId, ev.id);
    assert.equal(activities[0].typeSuggested, ev.type);
  });
});

describe('generateAnomalyLogs', () => {
  test('produces exactly the three exception kinds the panel demos', () => {
    const logs = generateAnomalyLogs();
    const { exceptions } = runPipeline(logs);
    assert.deepEqual(
      exceptions.map((e) => e.type).sort(),
      ['DOUBLE_OUT', 'ORPHAN_RETURN', 'UNKNOWN_TAG']
    );
  });

  test('timestamps follow the wall clock so re-injected logs are not deduped', () => {
    mock.timers.enable({ apis: ['Date'], now: new Date('2026-07-21T08:00:00Z') });
    const first = generateAnomalyLogs();
    mock.timers.tick(60_000);
    const second = generateAnomalyLogs();

    assert.deepEqual(first.map((l) => l.ts), [
      '2026-07-21T08:00:00.000Z', '2026-07-21T08:00:10.000Z',
      '2026-07-21T08:00:20.000Z', '2026-07-21T08:00:30.000Z',
    ]);
    assert.equal(second[0].ts, '2026-07-21T08:01:00.000Z');
  });

  test('the unknown tag differs between calls', () => {
    const unknown = (logs) => logs.find((l) => !ASSET_BY_TAG[l.rfidTag]).rfidTag;
    const tags = new Set();
    for (let i = 0; i < 20; i++) tags.add(unknown(generateAnomalyLogs()));

    for (const t of tags) assert.match(t, /^TAGX\d{4}$/);
    assert.ok(tags.size > 1);
  });
});
