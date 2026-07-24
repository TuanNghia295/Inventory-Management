// REST API: ingest (-> Kafka), grouping (Postgres -> pipeline -> Postgres), review.

import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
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
import {
  ACTIVITY_STATUSES,
  ACTIVITY_TYPES,
  BadRequest,
  parseCount,
  parseDate,
  parseEnum,
  parseId,
  parseIdList,
  parseMovementLogs,
} from './validate.js';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: config.corsOrigins.length ? config.corsOrigins : false }));
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Shared-secret auth for every other /api route. Without a configured key the
// API stays open for local development only (config rejects that in production).
app.use('/api', (req, res, next) => {
  if (!config.apiKey) return next();
  const provided = req.get('x-api-key') || '';
  const expected = config.apiKey;
  const ok =
    provided.length === expected.length &&
    timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  if (!ok) return res.status(401).json({ error: 'unauthorized' });
  next();
});

// Errors: log the detail server-side, return a generic message to the client so
// stack traces / driver internals are never exposed.
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  if (e instanceof BadRequest) return res.status(400).json({ error: e.message });
  console.error(e);
  res.status(500).json({ error: 'internal server error' });
});

// Ingest movement logs from readers -> Kafka topic.
app.post('/api/movements/ingest', wrap(async (req, res) => {
  const logs = parseMovementLogs(req.body, config.maxIngestBatch);
  const n = await publishLogs(logs);
  res.json({ published: n });
}));

if (config.demoRoutes) {
  // Demo: simulate RFID readers by publishing the built-in sample dataset to Kafka.
  app.post('/api/demo/simulate', wrap(async (_req, res) => {
    const n = await publishLogs(SAMPLE_LOGS);
    res.json({ published: n });
  }));

  // Demo: generate N randomized activity scenarios (fresh logs + linked purpose
  // events) and publish logs to Kafka; persist the purpose events to Postgres.
  app.post('/api/demo/generate', wrap(async (req, res) => {
    const count = parseCount(req.query.count ?? req.body?.count, 3, 4);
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
}

// List business purpose events + quantity reconciliation (expected vs scanned).
app.get('/api/purpose-events', wrap(async (req, res) => {
  res.json(await getPurposeEvents(parseDate(req.query.date)));
}));

// Movement exceptions surfaced during grouping (double-out, orphan, unknown tag).
app.get('/api/exceptions', wrap(async (_req, res) => {
  res.json(await getExceptions());
}));

// Mark an exception resolved (acknowledge / ignore).
app.post('/api/exceptions/resolve', wrap(async (req, res) => {
  const { sig, action } = req.body || {};
  if (typeof sig !== 'string' || !sig || sig.length > 200) throw new BadRequest('sig required');
  res.json(await resolveException(sig, parseEnum(action, ['ACK', 'REGISTER'], 'action') || 'ACK'));
}));

// Register an unknown tag into the asset master (resolves its exception too).
app.post('/api/exceptions/register', wrap(async (req, res) => {
  const { rfidTag, name, category, upn, sig } = req.body || {};
  const optional = (v, max, field) => {
    if (v == null || v === '') return null;
    if (typeof v !== 'string' || v.length > max) throw new BadRequest(`invalid ${field}`);
    return v;
  };
  const r = await registerAsset({
    rfidTag: parseId(rfidTag, 'rfidTag'),
    name: optional(name, 255, 'name'),
    category: optional(category, 100, 'category'),
    upn: optional(upn, 20, 'upn'),
    sig: optional(sig, 200, 'sig'),
  });
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
}));

// Raw movement-log count (to visualize data flowing in via Kafka -> consumer).
app.get('/api/movements/count', wrap(async (req, res) => {
  res.json({ count: await countLogs(parseDate(req.query.date)) });
}));

// Run the grouping pipeline over persisted logs for a date, then store activities.
app.post('/api/grouping/run', wrap(async (req, res) => {
  const date = parseDate(req.query.date ?? req.body?.date);
  const logs = await getLogsByDate(date);
  const events = await getPurposeEvents(date);
  const assetByTag = await getAssetByTag(); // DB master incl. registered tags
  const result = runPipeline(logs, events, assetByTag);
  await saveGrouping(result);
  res.json({ activities: result.activities.length, stats: result.stats });
}));

app.get('/api/activities', wrap(async (req, res) => {
  res.json(await getActivities({
    date: parseDate(req.query.date),
    status: parseEnum(req.query.status, ACTIVITY_STATUSES, 'status'),
  }));
}));

app.get('/api/activities/:id', wrap(async (req, res) => {
  const a = await getActivity(parseId(req.params.id));
  if (!a) return res.status(404).json({ error: 'not found' });
  res.json(a);
}));

app.post('/api/activities/:id/confirm', wrap(async (req, res) => {
  const a = await confirmActivity(
    parseId(req.params.id),
    parseEnum(req.body?.type, ACTIVITY_TYPES, 'type')
  );
  if (!a) return res.status(404).json({ error: 'not found' });
  res.json(a);
}));

app.post('/api/activities/:id/reject', wrap(async (req, res) => {
  const a = await rejectActivity(parseId(req.params.id));
  if (!a) return res.status(404).json({ error: 'not found' });
  res.json(a);
}));

// Split an activity: move selected assetIds into a new activity.
app.post('/api/activities/:id/split', wrap(async (req, res) => {
  const r = await splitActivity(parseId(req.params.id), parseIdList(req.body?.assetIds, 'assetIds'));
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
}));

// Skip an unknown-tag item out of an activity (bad read / not registering it).
app.post('/api/activities/:id/skip-item', wrap(async (req, res) => {
  const rfidTag = parseId(req.body?.rfidTag, 'rfidTag');
  res.json(await skipActivityItem(parseId(req.params.id), rfidTag));
}));

// Merge multiple activities into the first id.
app.post('/api/activities/merge', wrap(async (req, res) => {
  const r = await mergeActivities(parseIdList(req.body?.ids, 'ids', { min: 2 }));
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
}));

app.get('/api/movements/outstanding', wrap(async (req, res) => {
  res.json(await getOutstanding(parseDate(req.query.date)));
}));

// On-hand inventory per UPN (IN/RETURN = +1, OUT = -1).
app.get('/api/inventory', wrap(async (req, res) => {
  res.json(await getInventory(parseDate(req.query.date)));
}));

// Device/asset registry + per-asset detail with movement history.
app.get('/api/assets', wrap(async (req, res) => {
  const { q, status, page, pageSize } = req.query;
  if (q != null && (typeof q !== 'string' || q.length > 100)) throw new BadRequest('invalid q');
  res.json(await getAssets({
    q,
    status: parseEnum(status, ['IN_WAREHOUSE', 'OUT'], 'status'),
    page: parseCount(page, 1, 100000),
    pageSize: parseCount(pageSize, 10, 100),
  }));
}));

app.get('/api/assets/:ref', wrap(async (req, res) => {
  const a = await getAssetDetail(parseId(req.params.ref, 'ref'));
  if (!a) return res.status(404).json({ error: 'asset not found' });
  res.json(a);
}));

app.get('/api/summary', wrap(async (req, res) => {
  res.json(await getSummary(parseDate(req.query.date)));
}));

app.listen(config.port, () => console.log(`RFID grouping API on http://localhost:${config.port}`));

// Start the Kafka consumer in-process (non-fatal: API still serves if Kafka is down).
startConsumer()
  .then(() => console.log('Kafka consumer started (topic: movement-logs)'))
  .catch((e) => console.error('⚠ Kafka consumer not started:', e.message));
