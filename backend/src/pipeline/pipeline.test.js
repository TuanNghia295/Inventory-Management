import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from './index.js';
import { SAMPLE_LOGS } from '../data/sampleLogs.js';

test('removes duplicate reads (Edge Case 1)', () => {
  const { stats } = runPipeline(SAMPLE_LOGS);
  assert.equal(stats.duplicatesRemoved, 2); // TAG0001 read 3x -> 2 dropped
});

test('groups by UPN + gate + time; Monitor splits off by time gap', () => {
  const { activities } = runPipeline(SAMPLE_LOGS);
  // 3 same-time clusters + Monitor (10:30) as its own late cluster = 4
  assert.equal(activities.length, 4);
});

test('suggests Rental for the camera kit cluster', () => {
  const { activities } = runPipeline(SAMPLE_LOGS);
  const cam = activities.find((a) => a.items.some((i) => i.assetName.includes('Camera Sony FX3')));
  assert.equal(cam.typeSuggested, 'Rental');
});

test('flags Monitor as outstanding (Edge Case 2, missing return)', () => {
  const { outstanding } = runPipeline(SAMPLE_LOGS);
  assert.ok(outstanding.some((o) => o.assetName === 'Monitor Dell 27'));
});
