// REST API: ingest (-> Kafka), grouping (Postgres -> pipeline -> Postgres), review.

import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { NotFoundError, ValidationError } from './errors.js';
import { parseCount, parseDateParam } from './validate.js';
import { runPipeline } from './pipeline/index.js';
import { SAMPLE_LOGS } from './data/sampleLogs.js';
import { generateLogs } from './data/generate.js';
import { generateAnomalyLogs } from './data/anomaly.js';
import { publishLogs } from './kafka/producer.js';
import { startConsumer } from './kafka/consumer.js';
import {
  getLogsByDate,
  saveGrouping,
  getActivities,
  getActivity,
  confirmActivity,
  rejectActivity,
  splitActivity,
  mergeActivities,
  getOutstanding,
  getSummary,
  countLogs,
  getPurposeEvents,
  insertPurposeEvent,
  getInventory,
  getAssets,
  getAssetDetail,
  getExceptions,
  resolveException,
  registerAsset,
  skipActivityItem,
  getAssetByTag,
} from './repo.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Forward every failure (sync throws included) to the error middleware below,
// so nothing is answered twice or lost as an unhandled rejection.
const wrap = (fn) => (req, res, next) => {
  Promise.resolve()
    .then(() => fn(req, res))
    .catch(next);
};

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Ingest movement logs from readers -> Kafka topic.
app.post('/api/movements/ingest', wrap(async (req, res) => {
  const logs = Array.isArray(req.body) ? req.body : req.body?.logs;
  const n = await publishLogs(logs);
  res.json({ published: n });
}));

// Demo: simulate RFID readers by publishing the built-in sample dataset to Kafka.
app.post('/api/demo/simulate', wrap(async (_req, res) => {
  const n = await publishLogs(SAMPLE_LOGS);
  res.json({ published: n });
}));

// Demo: generate N randomized activity scenarios (fresh logs + linked purpose
// events) and publish logs to Kafka; persist the purpose events to Postgres.
app.post('/api/demo/generate', wrap(async (req, res) => {
  const count = parseCount(req.query.count ?? req.body?.count, 3);
  const { logs, events } = generateLogs(count);
  for (const ev of events) await insertPurposeEvent(ev);
  const published = await publishLogs(logs);
  res.json({ published, scenarios: count, events: events.length });
}));

// Demo: inject anomaly logs (double-out, unknown tag, orphan return) via Kafka.
app.post('/api/demo/anomaly', wrap(async (_req, res) => {
  const published = await publishLogs(generateAnomalyLogs());
  res.json({ published });
}));

// List business purpose events + quantity reconciliation (expected vs scanned).
app.get('/api/purpose-events', wrap(async (req, res) => {
  res.json(await getPurposeEvents(parseDateParam(req.query.date)));
}));

// Movement exceptions surfaced during grouping (double-out, orphan, unknown tag).
app.get('/api/exceptions', wrap(async (_req, res) => {
  res.json(await getExceptions());
}));

// Mark an exception resolved (acknowledge / ignore).
app.post('/api/exceptions/resolve', wrap(async (req, res) => {
  const { sig, action } = req.body || {};
  if (!sig) throw new ValidationError('sig required');
  res.json(await resolveException(sig, action || 'ACK'));
}));

// Register an unknown tag into the asset master (resolves its exception too).
app.post('/api/exceptions/register', wrap(async (req, res) => {
  res.json(await registerAsset(req.body || {}));
}));

// Raw movement-log count (to visualize data flowing in via Kafka -> consumer).
app.get('/api/movements/count', wrap(async (req, res) => {
  res.json({ count: await countLogs(parseDateParam(req.query.date)) });
}));

// Run the grouping pipeline over persisted logs for a date, then store activities.
app.post('/api/grouping/run', wrap(async (req, res) => {
  const date = parseDateParam(req.query.date ?? req.body?.date);
  const logs = await getLogsByDate(date);
  const events = await getPurposeEvents(date);
  const assetByTag = await getAssetByTag(); // DB master incl. registered tags
  const result = runPipeline(logs, events, assetByTag);
  await saveGrouping(result);
  res.json({ activities: result.activities.length, stats: result.stats });
}));

app.get('/api/activities', wrap(async (req, res) => {
  res.json(await getActivities({ date: parseDateParam(req.query.date), status: req.query.status }));
}));

app.get('/api/activities/:id', wrap(async (req, res) => {
  const a = await getActivity(req.params.id);
  if (!a) throw new NotFoundError('activity not found');
  res.json(a);
}));

app.post('/api/activities/:id/confirm', wrap(async (req, res) => {
  const a = await confirmActivity(req.params.id, req.body?.type);
  if (!a) throw new NotFoundError('activity not found');
  res.json(a);
}));

app.post('/api/activities/:id/reject', wrap(async (req, res) => {
  const a = await rejectActivity(req.params.id);
  if (!a) throw new NotFoundError('activity not found');
  res.json(a);
}));

// Split an activity: move selected assetIds into a new activity.
app.post('/api/activities/:id/split', wrap(async (req, res) => {
  res.json(await splitActivity(req.params.id, req.body?.assetIds));
}));

// Skip an unknown-tag item out of an activity (bad read / not registering it).
app.post('/api/activities/:id/skip-item', wrap(async (req, res) => {
  const { rfidTag } = req.body || {};
  if (!rfidTag) throw new ValidationError('rfidTag required');
  res.json(await skipActivityItem(req.params.id, rfidTag));
}));

// Merge multiple activities into the first id.
app.post('/api/activities/merge', wrap(async (req, res) => {
  res.json(await mergeActivities(req.body?.ids));
}));

app.get('/api/movements/outstanding', wrap(async (req, res) => {
  res.json(await getOutstanding(parseDateParam(req.query.date)));
}));

// On-hand inventory per UPN (IN/RETURN = +1, OUT = -1).
app.get('/api/inventory', wrap(async (req, res) => {
  res.json(await getInventory(parseDateParam(req.query.date)));
}));

// Device/asset registry + per-asset detail with movement history.
app.get('/api/assets', wrap(async (req, res) => {
  const { q, status, page, pageSize } = req.query;
  res.json(await getAssets({ q, status, page, pageSize }));
}));

app.get('/api/assets/:ref', wrap(async (req, res) => {
  const a = await getAssetDetail(req.params.ref);
  if (!a) throw new NotFoundError('asset not found');
  res.json(a);
}));

app.get('/api/summary', wrap(async (req, res) => {
  res.json(await getSummary(parseDateParam(req.query.date)));
}));

app.use((_req, res) => res.status(404).json({ error: 'route not found' }));

const statusOf = (v) => (Number.isInteger(v) && v >= 400 && v <= 599 ? v : null);

// Single place where a failure becomes a response: 4xx for client mistakes,
// 500 (details logged server-side only) for anything unexpected.
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  // HttpError carries `status`; express.json() body-parse failures carry `statusCode`.
  const status = statusOf(err.status) ?? statusOf(err.statusCode) ?? 500;
  if (status >= 500) console.error('[api] unhandled error:', err);
  else console.warn(`[api] ${status}: ${err.message}`);
  res.status(status).json({ error: status >= 500 ? 'internal server error' : err.message });
});

const server = app.listen(config.port, () =>
  console.log(`RFID grouping API on http://localhost:${config.port}`)
);
server.on('error', (e) => {
  console.error('failed to start HTTP server:', e);
  process.exit(1);
});

// Start the Kafka consumer in-process (non-fatal: API still serves if Kafka is down).
startConsumer()
  .then(() => console.log('Kafka consumer started (topic: movement-logs)'))
  .catch((e) => console.error('⚠ Kafka consumer not started:', e));

process.on('unhandledRejection', (reason) => console.error('unhandled rejection:', reason));
process.on('uncaughtException', (e) => {
  console.error('uncaught exception:', e);
  process.exit(1);
});
