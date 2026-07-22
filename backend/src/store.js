// In-memory store for the MVP (production target = PostgreSQL, see Docs/Database_And_Flow.md).

import { runPipeline } from './pipeline/index.js';
import { SAMPLE_LOGS } from './data/sampleLogs.js';

let state = { activities: [], outstanding: [], orphanReturns: [], stats: {}, feedback: [] };

export function regroup(logs = SAMPLE_LOGS) {
  const result = runPipeline(logs);
  state = { ...result, feedback: state.feedback };
  return result;
}

export function getActivities({ date, status } = {}) {
  return state.activities.filter(
    (a) => (!date || a.activityDate === date) && (!status || a.status === status)
  );
}

export function getActivity(id) {
  return state.activities.find((a) => a.id === id);
}

export function getOutstanding() {
  return state.outstanding;
}

export function getSummary() {
  return {
    total: state.activities.length,
    pending: state.activities.filter((a) => a.status === 'PENDING_REVIEW').length,
    confirmed: state.activities.filter((a) => a.status === 'CONFIRMED').length,
    outstanding: state.outstanding.length,
    orphanReturns: state.orphanReturns.length,
    stats: state.stats,
  };
}

export function confirmActivity(id, type) {
  const a = getActivity(id);
  if (!a) return null;
  const oldType = a.typeConfirmed || a.typeSuggested;
  a.typeConfirmed = type || a.typeSuggested;
  a.status = 'CONFIRMED';
  recordFeedback(id, oldType, a.typeConfirmed, type && type !== a.typeSuggested ? 'EDIT_TYPE' : 'CONFIRM');
  return a;
}

export function rejectActivity(id) {
  const a = getActivity(id);
  if (!a) return null;
  a.status = 'REJECTED';
  recordFeedback(id, a.typeSuggested, null, 'REJECT');
  return a;
}

function recordFeedback(activityId, oldType, newType, action) {
  state.feedback.push({ activityId, oldType, newType, action, ts: new Date().toISOString() });
}

// seed on load
regroup();
