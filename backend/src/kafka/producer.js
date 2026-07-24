import { kafka, TOPIC } from './client.js';
import { validateLogs } from '../validate.js';

let producer;

export async function getProducer() {
  if (!producer) {
    const p = kafka.producer();
    // Only memoize once connected: caching a producer whose connect() failed
    // would make every later publish fail against a dead instance.
    await p.connect();
    producer = p;
  }
  return producer;
}

// Publish movement logs. Partition key = gate to preserve per-gate ordering.
export async function publishLogs(logs) {
  validateLogs(logs);
  const p = await getProducer();
  await p.send({
    topic: TOPIC,
    messages: logs.map((log) => ({ key: log.gate || 'default', value: JSON.stringify(log) })),
  });
  return logs.length;
}

export async function disconnectProducer() {
  const p = producer;
  producer = null;
  if (p) await p.disconnect();
}
