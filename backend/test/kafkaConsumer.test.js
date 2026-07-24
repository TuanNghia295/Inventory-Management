// Unit tests for the Kafka consumer (src/kafka/consumer.js): subscription setup
// and the per-message handler. The Kafka client and the database are mocked.

import { test, describe, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { loadRepoWithFakeDb } from './helpers/fakeDb.js';

const TOPIC = 'movement-logs';

function createFakeBroker() {
  const state = { subscriptions: [], groupIds: [], handler: null };
  state.consumer = ({ groupId }) => {
    state.groupIds.push(groupId);
    return {
      connect: async () => {},
      subscribe: async (opts) => { state.subscriptions.push(opts); },
      run: async ({ eachMessage }) => { state.handler = eachMessage; },
    };
  };
  return state;
}

let broker = createFakeBroker();
let db;

mock.module(new URL('../src/kafka/client.js', import.meta.url).href, {
  namedExports: { TOPIC, kafka: { consumer: (opts) => broker.consumer(opts) } },
});
await loadRepoWithFakeDb();
const { startConsumer } = await import('../src/kafka/consumer.js');

// Fresh broker + database per test; silence the consumer's progress logging.
beforeEach(async () => {
  broker = createFakeBroker();
  ({ db } = await loadRepoWithFakeDb());
  mock.method(console, 'log', () => {});
  mock.method(console, 'error', () => {});
});

const insertedLogs = () => db.find(/INSERT INTO movement_log/).map((c) => c.params);

const message = (value, offset = '0') => ({
  topic: TOPIC, partition: 0, message: { offset, value: Buffer.from(value) },
});

describe('startConsumer', () => {
  test('subscribes to the movement topic from the beginning', async () => {
    await startConsumer();
    assert.deepEqual(broker.groupIds, ['rfid-grouping']);
    assert.deepEqual(broker.subscriptions, [{ topic: TOPIC, fromBeginning: true }]);
    assert.equal(typeof broker.handler, 'function');
  });

  test('persists each decoded movement log', async () => {
    await startConsumer();
    const log = { ts: '2026-07-21T08:00:00Z', rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', upn: 'U1' };
    await broker.handler(message(JSON.stringify(log)));
    assert.deepEqual(insertedLogs(), [
      ['TAG0001', 'OUT', 'Gate A', 'U1', '2026-07-21T08:00:00Z', 'TAG0001|Gate A|OUT|2026-07-21T08:00:00Z'],
    ]);
  });

  test('a malformed message is logged and skipped, not thrown', async () => {
    await startConsumer();
    await broker.handler(message('{not json'));
    await broker.handler(message(JSON.stringify({ rfidTag: 'TAG0002', direction: 'IN', gate: 'Gate A', ts: '2026-07-21T08:00:00Z' }), '1'));

    assert.deepEqual(insertedLogs().map((p) => p[0]), ['TAG0002']);
    assert.equal(console.error.mock.callCount(), 1);
  });
});
