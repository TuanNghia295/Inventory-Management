// Minimal env loader (no external dep). Reads .env if present.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(dir, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim();
  }
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';
const bool = (v, fallback) => (v == null || v === '' ? fallback : /^(1|true|yes|on)$/i.test(v));

const databaseUrl = process.env.DATABASE_URL || (isProd ? '' : 'postgres://rfid:rfid@localhost:5432/rfid');
if (!databaseUrl) throw new Error('DATABASE_URL is required when NODE_ENV=production');

const apiKey = process.env.API_KEY || '';
if (isProd && !apiKey) throw new Error('API_KEY is required when NODE_ENV=production');

export const config = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT || 4000),
  databaseUrl,
  // Shared-secret required in the X-API-Key header for every /api route except
  // /api/health. Optional in development so the local demo keeps working.
  apiKey,
  // Browser origins allowed to call the API (credentialed cross-origin reads).
  corsOrigins: (process.env.CORS_ORIGINS || (isProd ? '' : 'http://localhost:5173'))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // Data-generating demo routes (/api/demo/*): off by default outside development.
  demoRoutes: bool(process.env.ENABLE_DEMO_ROUTES, !isProd),
  maxIngestBatch: Number(process.env.MAX_INGEST_BATCH || 5000),
  kafka: {
    brokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
    topic: process.env.KAFKA_TOPIC || 'movement-logs',
    groupId: process.env.KAFKA_GROUP_ID || 'rfid-grouping',
  },
};
