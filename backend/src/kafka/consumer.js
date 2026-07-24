// Kafka consumer: reads movement logs and persists them to Postgres (raw layer).
// Run as a separate process: `npm run consumer`.

import { kafka, TOPIC } from './client.js';
import { config } from '../config.js';
import { insertLog } from '../repo.js';
import { parseMovementLog } from '../validate.js';

export async function startConsumer() {
  const consumer = kafka.consumer({ groupId: config.kafka.groupId });
  await consumer.connect();
  await consumer.subscribe({ topic: TOPIC, fromBeginning: true });
  console.log(`Consumer subscribed to "${TOPIC}"`);

  let count = 0;
  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      try {
        const log = parseMovementLog(JSON.parse(message.value.toString()));
        if (!log) throw new Error('malformed movement log');
        await insertLog(log); // idempotent via ingest_key
        count += 1;
        console.log(
          `[kafka] #${count} ${topic}[p${partition}]@${message.offset} ` +
            `${log.rfidTag} ${log.direction} @ ${log.gate}`
        );
      } catch (e) {
        console.error('bad message:', e.message); // -> dead-letter in production
      }
    },
  });
  return consumer;
}

// Allow running standalone.
if (import.meta.url === `file://${process.argv[1]}`) {
  startConsumer().catch((e) => {
    console.error('consumer failed:', e.message);
    process.exit(1);
  });
}
