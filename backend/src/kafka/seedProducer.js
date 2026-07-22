// Simulates RFID readers by publishing the sample dataset to Kafka.
// Run: `npm run seed:produce`

import { publishLogs, disconnectProducer } from './producer.js';
import { SAMPLE_LOGS } from '../data/sampleLogs.js';

async function run() {
  const n = await publishLogs(SAMPLE_LOGS);
  console.log(`✓ published ${n} movement logs to Kafka`);
  await disconnectProducer();
}

run().catch((e) => {
  console.error('seed produce failed:', e.message);
  process.exit(1);
});
