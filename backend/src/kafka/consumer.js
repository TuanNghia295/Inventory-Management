// Kafka consumer: reads movement logs and persists them to Postgres (raw layer).
// Run as a separate process: `npm run consumer`.

import { kafka, TOPIC } from './client.js';
import { config } from '../config.js';
import { insertLog } from '../repo.js';
import { ValidationError } from '../errors.js';

// A message we can never process (bad JSON / invalid payload) is skipped so the
// partition is not blocked; anything else (Postgres down, connection reset) is
// rethrown so kafkajs retries and the offset is NOT committed.
function isPoisonMessage(err) {
  return err instanceof SyntaxError || err instanceof ValidationError;
}

export async function startConsumer() {
  const consumer = kafka.consumer({ groupId: config.kafka.groupId });
  consumer.on(consumer.events.CRASH, ({ payload }) =>
    console.error('[kafka] consumer crashed:', payload?.error, `restart=${payload?.restart}`)
  );
  await consumer.connect();
  await consumer.subscribe({ topic: TOPIC, fromBeginning: true });
  console.log(`Consumer subscribed to "${TOPIC}"`);

  let count = 0;
  let skipped = 0;
  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      let log;
      try {
        log = JSON.parse(message.value.toString());
        await insertLog(log);
      } catch (e) {
        const at = `${topic}[p${partition}]@${message.offset}`;
        if (isPoisonMessage(e)) {
          skipped += 1;
          // -> dead-letter topic in production
          console.error(`[kafka] skipping unprocessable message ${at} (#${skipped}): ${e.message}`);
          return;
        }
        console.error(`[kafka] failed to persist ${at}, will retry:`, e);
        throw e;
      }
      count += 1;
      console.log(
        `[kafka] #${count} ${topic}[p${partition}]@${message.offset} ` +
          `${log.rfidTag} ${log.direction} @ ${log.gate}`
      );
    },
  });
  return consumer;
}

// Allow running standalone.
if (import.meta.url === `file://${process.argv[1]}`) {
  startConsumer().catch((e) => {
    console.error('consumer failed:', e);
    process.exit(1);
  });
}
