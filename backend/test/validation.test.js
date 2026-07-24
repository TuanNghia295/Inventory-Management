// Input validation: malformed payloads must fail loudly (ValidationError),
// never reach Postgres as NULLs or an invalid ::date cast.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCount, parseDateParam, validateLog, validateLogs } from '../src/validate.js';
import { ValidationError } from '../src/errors.js';

const VALID = { rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', ts: '2026-07-21T08:00:00+00:00' };

test('validateLog accepts a well-formed log', () => {
  assert.doesNotThrow(() => validateLog(VALID));
});

test('validateLog rejects missing fields, bad direction and bad timestamp', () => {
  for (const bad of [
    null,
    { ...VALID, rfidTag: undefined },
    { ...VALID, gate: '' },
    { ...VALID, direction: 'SIDEWAYS' },
    { ...VALID, ts: 'not-a-date' },
  ]) {
    assert.throws(() => validateLog(bad), ValidationError);
  }
});

test('validateLogs rejects a non-array payload', () => {
  assert.throws(() => validateLogs({ logs: [VALID] }), ValidationError);
  assert.deepEqual(validateLogs([VALID]), [VALID]);
});

test('parseDateParam accepts YYYY-MM-DD and null, rejects anything else', () => {
  assert.equal(parseDateParam('2026-07-21'), '2026-07-21');
  assert.equal(parseDateParam(undefined), null);
  assert.equal(parseDateParam(''), null);
  assert.throws(() => parseDateParam('21/07/2026'), ValidationError);
  assert.throws(() => parseDateParam('2026-13-45'), ValidationError);
});

test('parseCount falls back and bounds the range', () => {
  assert.equal(parseCount(undefined, 3), 3);
  assert.equal(parseCount('5', 3), 5);
  assert.throws(() => parseCount('0', 3), ValidationError);
  assert.throws(() => parseCount('abc', 3), ValidationError);
  assert.throws(() => parseCount('999', 3), ValidationError);
});
