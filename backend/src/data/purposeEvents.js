// Purpose Events - business events (from a separate system) that carry the
// activity PURPOSE. Linked to movement clusters by (upn + date). See
// Docs/03-Grouping-Engine.md (B4.5). Activity type comes from here, not from direction.

export const PURPOSE_EVENTS = [
  { id: 'EV-1001', type: 'Rental',         upn: '100000000001', date: '2026-07-21', ref: 'SO-8842', note: 'Thuê camera kit — Studio X' },
  { id: 'EV-1002', type: 'Internal Usage', upn: '100000000002', date: '2026-07-21', ref: 'IU-3310', note: 'IT nội bộ — phòng họp tầng 5' },
  { id: 'EV-1003', type: 'Training',       upn: '100000000003', date: '2026-07-21', ref: 'TR-2211', note: 'Buổi training quay dựng' },
];
