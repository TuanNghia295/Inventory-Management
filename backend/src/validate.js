// Input validation for untrusted request bodies / query strings.

export const DIRECTIONS = ['OUT', 'IN', 'RETURN'];
export const ACTIVITY_TYPES = ['Rental', 'Training', 'Maintenance', 'Internal Usage', 'Other'];
export const ACTIVITY_STATUSES = ['PENDING_REVIEW', 'CONFIRMED', 'REJECTED'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9._:-]{1,60}$/;

const str = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

// 'YYYY-MM-DD' or null. Throws on anything else so bad input never reaches SQL.
export function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !DATE_RE.test(v) || Number.isNaN(Date.parse(v))) {
    throw new BadRequest('date must be YYYY-MM-DD');
  }
  return v;
}

export function parseEnum(v, allowed, field) {
  if (v == null || v === '') return null;
  if (!allowed.includes(v)) throw new BadRequest(`${field} must be one of: ${allowed.join(', ')}`);
  return v;
}

export function parseId(v, field = 'id') {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new BadRequest(`invalid ${field}`);
  return v;
}

export function parseIdList(v, field, { min = 1, max = 100 } = {}) {
  if (!Array.isArray(v) || v.length < min || v.length > max) {
    throw new BadRequest(`${field} must be an array of ${min}-${max} ids`);
  }
  return v.map((x) => parseId(x, field));
}

export function parseCount(v, fallback, max) {
  const n = Number(v ?? fallback);
  if (!Number.isFinite(n)) throw new BadRequest('count must be a number');
  return Math.min(max, Math.max(1, Math.floor(n)));
}

export class BadRequest extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

// A movement log as produced by readers / the demo generators. Returns a
// normalized copy with only the known fields (drops anything else).
export function parseMovementLog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rfidTag = str(raw.rfidTag, 50);
  const gate = str(raw.gate, 50);
  const ts = str(raw.ts, 40);
  if (!rfidTag || !gate || !ts) return null;
  if (!DIRECTIONS.includes(raw.direction)) return null;
  if (Number.isNaN(Date.parse(ts))) return null;
  const upn = raw.upn == null ? null : str(String(raw.upn), 20);
  return { rfidTag, direction: raw.direction, gate, upn, ts };
}

export function parseMovementLogs(body, maxBatch) {
  const logs = Array.isArray(body) ? body : body?.logs;
  if (!Array.isArray(logs) || logs.length === 0) throw new BadRequest('expected a non-empty array of logs');
  if (logs.length > maxBatch) throw new BadRequest(`too many logs (max ${maxBatch})`);
  return logs.map((raw, i) => {
    const log = parseMovementLog(raw);
    if (!log) throw new BadRequest(`invalid log at index ${i}`);
    return log;
  });
}
