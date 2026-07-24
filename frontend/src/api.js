// Every call rejects with an Error on network failure or a non-2xx response,
// so a failed request can never be rendered as if it were data.
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new ApiError(`cannot reach the server (${e.message})`, 0);
  }
  const text = await res.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) throw new ApiError(body?.error || `${res.status} ${res.statusText}`, res.status);
  if (body === null) throw new ApiError(`invalid JSON response from ${url}`, res.status);
  return body;
}

const post = (url, payload) =>
  request(url, {
    method: 'POST',
    ...(payload === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  });

export const api = {
  summary: () => request('/api/summary'),
  activities: () => request('/api/activities'),
  outstanding: () => request('/api/movements/outstanding'),
  inventory: () => request('/api/inventory'),
  purposeEvents: () => request('/api/purpose-events'),
  exceptions: () => request('/api/exceptions'),
  resolveException: (sig, action = 'ACK') => post('/api/exceptions/resolve', { sig, action }),
  registerTag: (payload) => post('/api/exceptions/register', payload),
  skipItem: (id, rfidTag) => post(`/api/activities/${id}/skip-item`, { rfidTag }),
  assets: ({ q = '', status = '', page = 1, pageSize = 10 } = {}) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    p.set('page', page);
    p.set('pageSize', pageSize);
    return request(`/api/assets?${p}`);
  },
  asset: (ref) => request(`/api/assets/${ref}`),
  rawCount: () => request('/api/movements/count'),
  simulate: () => post('/api/demo/simulate'),
  generate: (count = 3) => post(`/api/demo/generate?count=${count}`),
  anomaly: () => post('/api/demo/anomaly'),
  regroup: () => post('/api/grouping/run'),
  confirm: (id, type) => post(`/api/activities/${id}/confirm`, { type }),
  reject: (id) => post(`/api/activities/${id}/reject`),
  split: (id, assetIds) => post(`/api/activities/${id}/split`, { assetIds }),
  merge: (ids) => post('/api/activities/merge', { ids }),
};

export const ACTIVITY_TYPES = ['Rental', 'Training', 'Maintenance', 'Internal Usage', 'Other'];
