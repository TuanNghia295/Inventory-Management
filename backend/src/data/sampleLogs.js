// Sample Movement Logs (from Docs/reference/Dataset.md), enriched for the MVP demo.
//
// Notes on semantics (see Docs/01-Overview.md §3):
//   OUT    - asset taken out
//   RETURN - asset comes back to close a prior OUT (borrow -> return)
//   IN     - independent stock-in (NOT closing an OUT)
// The dataset labels returns as "IN"; here we use RETURN to exercise the
// pairing logic, and keep gate + a couple of edge cases for the demo.

const D = '2026-07-21';
const t = (hms) => `${D}T${hms}+00:00`;

export const SAMPLE_LOGS = [
  // ---- Group 1: OUT wave @ Gate A (Camera kit -> looks like Rental) ----
  { ts: t('08:00:01'), rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', upn: '100000000001' },
  // Edge Case 1 - duplicate reads of TAG0001
  { ts: t('08:00:02'), rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', upn: '100000000001' },
  { ts: t('08:00:03'), rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', upn: '100000000001' },
  { ts: t('08:00:05'), rfidTag: 'TAG0003', direction: 'OUT', gate: 'Gate A', upn: '100000000001' },
  { ts: t('08:00:09'), rfidTag: 'TAG0004', direction: 'OUT', gate: 'Gate A', upn: '100000000001' },
  { ts: t('08:00:13'), rfidTag: 'TAG0005', direction: 'OUT', gate: 'Gate A', upn: '100000000001' },

  // ---- Group 2: IT gear @ Gate A (Laptop + Projector -> Internal Usage) ----
  { ts: t('08:01:45'), rfidTag: 'TAG0006', direction: 'OUT', gate: 'Gate A', upn: '100000000002' },
  { ts: t('08:02:10'), rfidTag: 'TAG0007', direction: 'OUT', gate: 'Gate A', upn: '100000000002' },

  // ---- Group 3: @ Gate B (Camera + Speaker + HDMI -> Training) ----
  { ts: t('09:45:20'), rfidTag: 'TAG0002', direction: 'OUT', gate: 'Gate B', upn: '100000000003' },
  { ts: t('09:45:32'), rfidTag: 'TAG0008', direction: 'OUT', gate: 'Gate B', upn: '100000000003' },
  { ts: t('09:45:36'), rfidTag: 'TAG0009', direction: 'OUT', gate: 'Gate B', upn: '100000000003' },

  // ---- Edge Case 2: Missing return - Monitor goes OUT, never comes back ----
  { ts: t('10:30:00'), rfidTag: 'TAG0010', direction: 'OUT', gate: 'Gate A', upn: '100000000002' },

  // ---- Returns (RETURN closes the OUT) ----
  { ts: t('13:10:15'), rfidTag: 'TAG0001', direction: 'RETURN', gate: 'Gate A', upn: '100000000001' },
  { ts: t('13:10:20'), rfidTag: 'TAG0003', direction: 'RETURN', gate: 'Gate A', upn: '100000000001' },
  { ts: t('13:10:27'), rfidTag: 'TAG0004', direction: 'RETURN', gate: 'Gate A', upn: '100000000001' },
  { ts: t('13:10:35'), rfidTag: 'TAG0005', direction: 'RETURN', gate: 'Gate A', upn: '100000000001' },
  { ts: t('15:30:01'), rfidTag: 'TAG0006', direction: 'RETURN', gate: 'Gate A', upn: '100000000002' },
  { ts: t('15:30:20'), rfidTag: 'TAG0007', direction: 'RETURN', gate: 'Gate A', upn: '100000000002' },
  { ts: t('17:20:01'), rfidTag: 'TAG0002', direction: 'RETURN', gate: 'Gate B', upn: '100000000003' },
  { ts: t('17:20:10'), rfidTag: 'TAG0008', direction: 'RETURN', gate: 'Gate B', upn: '100000000003' },
  { ts: t('17:20:14'), rfidTag: 'TAG0009', direction: 'RETURN', gate: 'Gate B', upn: '100000000003' },
];
