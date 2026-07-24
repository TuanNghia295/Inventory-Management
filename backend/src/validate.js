import { ValidationError } from './errors.js';

const DIRECTIONS = new Set(['OUT', 'RETURN', 'IN']);

// Throws ValidationError for a malformed movement log, so callers can tell an
// unprocessable payload apart from a transient infrastructure failure.
export function validateLog(log) {
  if (!log || typeof log !== 'object') throw new ValidationError('log must be an object');
  if (!log.rfidTag) throw new ValidationError('rfidTag required');
  if (!log.gate) throw new ValidationError('gate required');
  if (!DIRECTIONS.has(log.direction)) {
    throw new ValidationError(`direction must be one of ${[...DIRECTIONS].join('|')}`);
  }
  if (!log.ts || Number.isNaN(new Date(log.ts).getTime())) {
    throw new ValidationError('ts must be a valid timestamp');
  }
}

// `date` query params are interpolated into ::date casts; reject anything that
// is not a plain YYYY-MM-DD so a typo is a 400 instead of a Postgres 500.
export function parseDateParam(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError(`date must be YYYY-MM-DD, got "${value}"`);
  }
  if (Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())) {
    throw new ValidationError(`invalid date "${value}"`);
  }
  return value;
}

export function parseCount(value, fallback, max = 50) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new ValidationError(`count must be an integer between 1 and ${max}`);
  }
  return n;
}

export function validateLogs(logs) {
  if (!Array.isArray(logs)) throw new ValidationError('expected array of logs');
  logs.forEach(validateLog);
  return logs;
}
