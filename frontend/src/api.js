const j = (r) => r.json();

export const api = {
  summary: () => fetch('/api/summary').then(j),
  activities: () => fetch('/api/activities').then(j),
  outstanding: () => fetch('/api/movements/outstanding').then(j),
  inventory: () => fetch('/api/inventory').then(j),
  purposeEvents: () => fetch('/api/purpose-events').then(j),
  exceptions: () => fetch('/api/exceptions').then(j),
  resolveException: (sig, action = 'ACK') =>
    fetch('/api/exceptions/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sig, action }),
    }).then(j),
  registerTag: (payload) =>
    fetch('/api/exceptions/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(j),
  skipItem: (id, rfidTag) =>
    fetch(`/api/activities/${encodeURIComponent(id)}/skip-item`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rfidTag }),
    }).then(j),
  assets: ({ q = '', status = '', page = 1, pageSize = 10 } = {}) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    p.set('page', page);
    p.set('pageSize', pageSize);
    return fetch(`/api/assets?${p}`).then(j);
  },
  asset: (ref) => fetch(`/api/assets/${encodeURIComponent(ref)}`).then(j),
  rawCount: () => fetch('/api/movements/count').then(j),
  simulate: () => fetch('/api/demo/simulate', { method: 'POST' }).then(j),
  generate: (count = 3) => fetch(`/api/demo/generate?count=${encodeURIComponent(count)}`, { method: 'POST' }).then(j),
  anomaly: () => fetch('/api/demo/anomaly', { method: 'POST' }).then(j),
  regroup: () => fetch('/api/grouping/run', { method: 'POST' }).then(j),
  confirm: (id, type) =>
    fetch(`/api/activities/${encodeURIComponent(id)}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type }),
    }).then(j),
  reject: (id) => fetch(`/api/activities/${encodeURIComponent(id)}/reject`, { method: 'POST' }).then(j),
  split: (id, assetIds) =>
    fetch(`/api/activities/${encodeURIComponent(id)}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetIds }),
    }).then(j),
  merge: (ids) =>
    fetch(`/api/activities/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }).then(j),
};

export const ACTIVITY_TYPES = ['Rental', 'Training', 'Maintenance', 'Internal Usage', 'Other'];
