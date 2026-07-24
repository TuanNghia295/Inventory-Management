// Unit tests for the Kafka producer wrapper (src/kafka/producer.js).
// src/kafka/client.js is module-mocked, so no broker is required.

import { test, describe, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

const TOPIC = 'movement-logs';

function createFakeBroker() {
  const state = { connects: 0, disconnects: 0, sent: [], producers: 0 };
  state.producer = () => {
    state.producers += 1;
    return {
      connect: async () => { state.connects += 1; },
      disconnect: async () => { state.disconnects += 1; },
      send: async (payload) => { state.sent.push(payload); },
    };
  };
  return state;
}

let broker = createFakeBroker();
mock.module(new URL('../src/kafka/client.js', import.meta.url).href, {
  namedExports: { TOPIC, kafka: { producer: () => broker.producer() } },
});
const { publishLogs, getProducer, disconnectProducer } = await import('../src/kafka/producer.js');

// Reset the module-level producer singleton and the fake broker per test.
beforeEach(async () => {
  await disconnectProducer();
  broker = createFakeBroker();
});

describe('publishLogs', () => {
  test('serializes each log and keys the message by gate', async () => {
    const logs = [
      { ts: '2026-07-21T08:00:00Z', rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', upn: 'U1' },
      { ts: '2026-07-21T08:00:05Z', rfidTag: 'TAG0002', direction: 'OUT', gate: 'Gate B', upn: 'U1' },
    ];
    const n = await publishLogs(logs);

    assert.equal(n, 2);
    assert.equal(broker.sent.length, 1);
    assert.equal(broker.sent[0].topic, TOPIC);
    assert.deepEqual(broker.sent[0].messages.map((m) => m.key), ['Gate A', 'Gate B']);
    assert.deepEqual(JSON.parse(broker.sent[0].messages[0].value), logs[0]);
  });

  test('falls back to a default partition key when the gate is missing', async () => {
    await publishLogs([{ rfidTag: 'TAG0001', direction: 'IN' }]);
    assert.equal(broker.sent[0].messages[0].key, 'default');
  });

  test('connects the producer once and reuses it', async () => {
    await publishLogs([{ gate: 'Gate A' }]);
    await publishLogs([{ gate: 'Gate A' }]);

    assert.equal(broker.producers, 1);
    assert.equal(broker.connects, 1);
    assert.equal(broker.sent.length, 2);
  });
});

describe('disconnectProducer', () => {
  test('disconnects an active producer and forces a reconnect afterwards', async () => {
    await getProducer();
    await disconnectProducer();
    await getProducer();

    assert.equal(broker.disconnects, 1);
    assert.equal(broker.connects, 2);
    assert.equal(broker.producers, 2);
  });

  test('is a no-op when nothing was ever connected', async () => {
    await disconnectProducer();
    assert.equal(broker.producers, 0);
    assert.equal(broker.disconnects, 0);
  });
});
