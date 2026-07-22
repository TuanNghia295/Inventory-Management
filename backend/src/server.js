// B7/B8/B9 - REST API for grouping, review, confirm.

import express from 'express';
import cors from 'cors';
import {
  regroup,
  getActivities,
  getActivity,
  getOutstanding,
  getSummary,
  confirmActivity,
  rejectActivity,
} from './store.js';

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/summary', (_req, res) => res.json(getSummary()));

// Re-run the grouping pipeline (over the seeded sample logs).
app.post('/api/grouping/run', (_req, res) => res.json(regroup()));

app.get('/api/activities', (req, res) => {
  const { date, status } = req.query;
  res.json(getActivities({ date, status }));
});

app.get('/api/activities/:id', (req, res) => {
  const a = getActivity(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  res.json(a);
});

app.post('/api/activities/:id/confirm', (req, res) => {
  const a = confirmActivity(req.params.id, req.body?.type);
  if (!a) return res.status(404).json({ error: 'not found' });
  res.json(a);
});

app.post('/api/activities/:id/reject', (req, res) => {
  const a = rejectActivity(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  res.json(a);
});

app.get('/api/movements/outstanding', (_req, res) => res.json(getOutstanding()));

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`RFID grouping API on http://localhost:${PORT}`));
