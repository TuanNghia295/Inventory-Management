// Shared time helpers used by the pipeline and the data-access layer.

export const toIso = (v) => (v == null ? null : new Date(v).toISOString());

// Postgres DATE columns come back as 'YYYY-MM-DD' strings (see db/pool.js),
// but a Date can still reach here from other sources.
export const toDateOnly = (v) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : v;

export const byTimeAsc = (key = 'ts') => (a, b) => new Date(a[key]) - new Date(b[key]);

export const sortByTime = (list, key = 'ts') => [...list].sort(byTimeAsc(key));

export const diffMinutes = (from, to) => (new Date(to) - new Date(from)) / 60000;

// Map rows, converting the given timestamp fields to ISO strings.
export const withIsoFields = (rows, ...fields) =>
  rows.map((r) => {
    const out = { ...r };
    for (const f of fields) out[f] = toIso(r[f]);
    return out;
  });
