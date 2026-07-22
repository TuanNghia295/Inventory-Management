import { kafka, TOPIC } from './client.js';

let producer;

export async function getProducer() {
  if (!producer) {
    producer = kafka.producer();
    await producer.connect();
  }
  return producer;
}

// Publish movement logs. Partition key = gate to preserve per-gate ordering.
export async function publishLogs(logs) {
  const p = await getProducer();
  await p.send({
    topic: TOPIC,
    messages: logs.map((log) => ({ key: log.gate || 'default', value: JSON.stringify(log) })),
  });
  return logs.length;
}

export async function disconnectProducer() {
  if (producer) await producer.disconnect();
  producer = null;
}
