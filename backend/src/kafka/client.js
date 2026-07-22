import { Kafka, logLevel } from 'kafkajs';
import { config } from '../config.js';

export const kafka = new Kafka({
  clientId: 'rfid-grouping',
  brokers: config.kafka.brokers,
  logLevel: logLevel.NOTHING,
  retry: { retries: 8 },
});

export const TOPIC = config.kafka.topic;
