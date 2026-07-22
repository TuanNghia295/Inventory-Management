const j = (r) => r.json();

export const api = {
  summary: () => fetch('/api/summary').then(j),
  activities: () => fetch('/api/activities').then(j),
  outstanding: () => fetch('/api/movements/outstanding').then(j),
  regroup: () => fetch('/api/grouping/run', { method: 'POST' }).then(j),
  confirm: (id, type) =>
    fetch(`/api/activities/${id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type }),
    }).then(j),
  reject: (id) => fetch(`/api/activities/${id}/reject`, { method: 'POST' }).then(j),
};

export const ACTIVITY_TYPES = ['Rental', 'Training', 'Maintenance', 'Internal Usage', 'Other'];
