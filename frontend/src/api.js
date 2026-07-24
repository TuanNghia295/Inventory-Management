const json = (r) => r.json();

const get = (url) => fetch(url).then(json);

const post = (url, body) =>
  fetch(url, {
    method: 'POST',
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).then(json);

export const api = {
  summary: () => get('/api/summary'),
  activities: () => get('/api/activities'),
  outstanding: () => get('/api/movements/outstanding'),
  inventory: () => get('/api/inventory'),
  purposeEvents: () => get('/api/purpose-events'),
  exceptions: () => get('/api/exceptions'),
  resolveException: (sig, action = 'ACK') => post('/api/exceptions/resolve', { sig, action }),
  registerTag: (payload) => post('/api/exceptions/register', payload),
  skipItem: (id, rfidTag) => post(`/api/activities/${id}/skip-item`, { rfidTag }),
  assets: ({ q = '', status = '', page = 1, pageSize = 10 } = {}) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    p.set('page', page);
    p.set('pageSize', pageSize);
    return get(`/api/assets?${p}`);
  },
  asset: (ref) => get(`/api/assets/${ref}`),
  rawCount: () => get('/api/movements/count'),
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

export const ASSET_CATEGORIES = ['Camera', 'Lighting', 'Audio', 'Accessory', 'IT'];
