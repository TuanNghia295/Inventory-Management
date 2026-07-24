// Unit tests for the PostgreSQL data-access layer (src/repo.js).
// src/db/pool.js is module-mocked, so these assert the SQL/params issued and
// the shape mapping done in JS — no database required.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadRepoWithFakeDb } from './helpers/fakeDb.js';

const ACTIVITY_ROW = {
  id: 'ACT-1',
  activity_date: '2026-07-21',
  upn: 'UPN-A',
  gate: 'Gate A',
  type_suggested: 'Rental',
  type_confirmed: null,
  confidence: 0.8,
  scores: { Rental: 0.8 },
  type_source: null,
  linked_event_id: null,
  linked_event_ref: null,
  status: 'PENDING_REVIEW',
};

const ITEM_ROW = {
  assetId: 'A001',
  assetName: 'Camera Sony FX3',
  category: 'Camera',
  outTs: '2026-07-21T08:00:00.000Z',
  outGate: 'Gate A',
  returnTs: null,
  returnGate: null,
  durationMin: null,
  pairStatus: 'OPEN',
};

const activityHandlers = (activity = ACTIVITY_ROW, items = [ITEM_ROW]) => [
  { match: /FROM activity a LEFT JOIN purpose_event/, rows: activity ? [activity] : [] },
  { match: /FROM activity_item WHERE activity_id/, rows: items },
];

describe('purpose events', () => {
  test('qtyStatus reconciles expected qty against scanned assets', async () => {
    const { repo } = await loadRepoWithFakeDb([
      {
        match: /FROM purpose_event pe/,
        rows: [
          { id: 'EV-1', type: 'Rental', upn: 'U1', event_date: '2026-07-21', ref: 'SO-1', note: null, qty: 3, scanned: '3' },
          { id: 'EV-2', type: 'Training', upn: 'U2', event_date: '2026-07-21', ref: 'TR-1', note: null, qty: 4, scanned: '2' },
          { id: 'EV-3', type: 'Rental', upn: 'U3', event_date: '2026-07-21', ref: 'SO-2', note: null, qty: 1, scanned: '2' },
          { id: 'EV-4', type: 'Other', upn: 'U4', event_date: '2026-07-21', ref: null, note: null, qty: null, scanned: '5' },
        ],
      },
    ]);

    const events = await repo.getPurposeEvents('2026-07-21');
    assert.deepEqual(events.map((e) => e.qtyStatus), ['MATCH', 'SHORT', 'OVER', null]);
    assert.equal(events[0].date, '2026-07-21');
    assert.equal(events[3].qty, null);
    assert.equal(events[3].scanned, 5);
  });

  test('insertPurposeEvent defaults optional columns to null', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    await repo.insertPurposeEvent({ id: 'EV-9', type: 'Rental', upn: 'U1', date: '2026-07-21' });
    const [call] = db.find(/INSERT INTO purpose_event/);
    assert.deepEqual(call.params, ['EV-9', 'Rental', 'U1', '2026-07-21', null, null, null]);
  });
});

describe('movement logs', () => {
  test('insertLog derives an idempotent ingest_key', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    await repo.insertLog({ rfidTag: 'TAG0001', gate: 'Gate A', direction: 'OUT', ts: '2026-07-21T08:00:00.000Z' });
    const [call] = db.find(/INSERT INTO movement_log/);
    assert.equal(call.params[3], null); // upn omitted -> null
    assert.equal(call.params[5], 'TAG0001|Gate A|OUT|2026-07-21T08:00:00.000Z');
  });

  test('getLogsByDate normalizes timestamps to ISO', async () => {
    const { repo } = await loadRepoWithFakeDb([
      {
        match: /FROM movement_log WHERE/,
        rows: [{ rfidTag: 'TAG0001', direction: 'OUT', gate: 'Gate A', upn: 'U1', ts: new Date('2026-07-21T08:00:00Z') }],
      },
    ]);
    const [log] = await repo.getLogsByDate('2026-07-21');
    assert.equal(log.ts, '2026-07-21T08:00:00.000Z');
  });

  test('countLogs returns the scalar count', async () => {
    const { repo } = await loadRepoWithFakeDb([{ match: /count\(\*\)::int AS n/, rows: [{ n: 7 }] }]);
    assert.equal(await repo.countLogs(null), 7);
  });
});

describe('saveGrouping', () => {
  const result = {
    activities: [
      {
        id: 'ACT-1',
        activityDate: '2026-07-21',
        upn: 'UPN-A',
        gate: 'Gate A',
        typeSuggested: 'Rental',
        confidence: 0.8,
        scores: { Rental: 0.8 },
        items: [
          { assetId: 'A001', assetName: 'Camera', category: 'Camera', outTs: '2026-07-21T08:00:00Z', outGate: 'Gate A', returnTs: null, returnGate: null, durationMin: null, pairStatus: 'OPEN' },
        ],
      },
    ],
    exceptions: [
      { type: 'ORPHAN_RETURN', rfidTag: 'TAG0008', assetRef: 'A008', assetName: 'Speaker JBL', upn: 'U1', gate: 'Gate B', ts: '2026-07-21T10:00:00Z', detail: 'x' },
    ],
  };

  test('clears stale pending activities before persisting the new set', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    await repo.saveGrouping(result);

    const statements = db.sql();
    const deleteIdx = statements.findIndex((s) => /DELETE FROM activity WHERE status = 'PENDING_REVIEW'/.test(s));
    const insertIdx = statements.findIndex((s) => /INSERT INTO activity \(/.test(s));
    assert.ok(deleteIdx >= 0 && deleteIdx < insertIdx);
    assert.equal(db.find(/INSERT INTO activity_item/).length, 1);
  });

  test('defaults typeSource to RULE and keys exceptions by signature', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    await repo.saveGrouping(result);

    const [activity] = db.find(/INSERT INTO activity \(/);
    assert.equal(activity.params[7], 'RULE');
    assert.equal(activity.params[8], null);

    const [exception] = db.find(/INSERT INTO movement_exception/);
    assert.equal(exception.params[8], 'ORPHAN_RETURN|TAG0008|2026-07-21T10:00:00Z');
    const [prune] = db.find(/DELETE FROM movement_exception WHERE sig/);
    assert.deepEqual(prune.params, [['ORPHAN_RETURN|TAG0008|2026-07-21T10:00:00Z']]);
  });

  test('with no exceptions detected the whole exception table is cleared', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    await repo.saveGrouping({ activities: [], exceptions: [] });
    assert.equal(db.find(/DELETE FROM movement_exception$/).length, 1);
    assert.equal(db.find(/DELETE FROM movement_exception WHERE sig/).length, 0);
  });
});

describe('exceptions', () => {
  test('getExceptions maps rows and tolerates a null ts', async () => {
    const { repo } = await loadRepoWithFakeDb([
      {
        match: /FROM movement_exception WHERE resolved = false/,
        rows: [
          { sig: 's1', type: 'UNKNOWN_TAG', rfidTag: 'TAGX', assetRef: null, assetName: 'TAGX', upn: null, gate: 'Gate A', ts: new Date('2026-07-21T09:00:00Z'), detail: 'd' },
          { sig: 's2', type: 'ORPHAN_RETURN', rfidTag: 'TAG1', assetRef: 'A1', assetName: 'n', upn: 'U1', gate: 'Gate B', ts: null, detail: 'd' },
        ],
      },
    ]);
    const rows = await repo.getExceptions();
    assert.equal(rows[0].ts, '2026-07-21T09:00:00.000Z');
    assert.equal(rows[1].ts, null);
  });

  test('resolveException reports whether a row matched', async () => {
    const { db, repo } = await loadRepoWithFakeDb([
      { match: /UPDATE movement_exception SET resolved/, rows: [], rowCount: 1 },
    ]);
    assert.deepEqual(await repo.resolveException('s1'), { ok: true });
    assert.deepEqual(db.find(/UPDATE movement_exception/)[0].params, ['s1', 'ACK']);

    const { repo: repo2 } = await loadRepoWithFakeDb();
    assert.deepEqual(await repo2.resolveException('missing', 'IGNORE'), { ok: false });
  });
});

describe('registerAsset', () => {
  test('rejects a missing rfidTag without touching the database', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    assert.deepEqual(await repo.registerAsset({}), { error: 'rfidTag required' });
    assert.equal(db.calls.length, 0);
  });

  test('defaults name/category, upserts the upn and resolves the exception', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    const r = await repo.registerAsset({ rfidTag: 'TAGX1', upn: 'U9', sig: 's1' });

    assert.deepEqual(r, { ok: true, assetRef: 'AX-TAGX1' });
    assert.deepEqual(db.find(/INSERT INTO upn/)[0].params, ['U9', null]);
    assert.deepEqual(db.find(/INSERT INTO asset/)[0].params, ['TAGX1', 'AX-TAGX1', 'U9', 'TAGX1', 'IT']);
    assert.deepEqual(db.find(/UPDATE activity_item SET asset_ref/)[0].params, ['TAGX1', 'AX-TAGX1', 'TAGX1', 'IT']);
    assert.deepEqual(db.find(/UPDATE movement_exception/)[0].params, ['s1', 'REGISTER']);
  });

  test('without a upn or sig only the asset master is written', async () => {
    const { db, repo } = await loadRepoWithFakeDb();
    await repo.registerAsset({ rfidTag: 'TAGX2', name: 'Scanner', category: 'Accessory' });
    assert.equal(db.find(/INSERT INTO upn/).length, 0);
    assert.equal(db.find(/UPDATE movement_exception/).length, 0);
    assert.deepEqual(db.find(/INSERT INTO asset/)[0].params.slice(3), ['Scanner', 'Accessory']);
  });
});

describe('skipActivityItem', () => {
  test('deletes the activity once its last item is skipped', async () => {
    const { db, repo } = await loadRepoWithFakeDb([
      { match: /COUNT\(\*\)::int AS n FROM activity_item/, rows: [{ n: 0 }] },
    ]);
    assert.deepEqual(await repo.skipActivityItem('ACT-1', 'TAGX'), { deleted: true });
    assert.deepEqual(db.find(/DELETE FROM activity WHERE id/)[0].params, ['ACT-1']);
  });

  test('rescores the activity when items remain', async () => {
    const { db, repo } = await loadRepoWithFakeDb([
      { match: /COUNT\(\*\)::int AS n FROM activity_item/, rows: [{ n: 2 }] },
      { match: /SELECT category, duration_min AS "durationMin"/, rows: [{ category: 'IT', durationMin: 30 }] },
      ...activityHandlers(),
    ]);
    const r = await repo.skipActivityItem('ACT-1', 'TAGX');
    assert.equal(r.ok, true);
    assert.equal(r.activity.id, 'ACT-1');

    const [rescore] = db.find(/UPDATE activity SET type_suggested/);
    assert.equal(rescore.params[1], 'Internal Usage'); // IT + short duration
    assert.ok(rescore.params[2] > 0.5);
  });
});

describe('read model', () => {
  test('getActivity hydrates items and defaults typeSource', async () => {
    const { repo } = await loadRepoWithFakeDb(activityHandlers());
    const a = await repo.getActivity('ACT-1');
    assert.equal(a.typeSource, 'RULE');
    assert.equal(a.linkedEventId, null);
    assert.deepEqual(a.items, [ITEM_ROW]);
  });

  test('getActivity returns null when the id is unknown', async () => {
    const { repo } = await loadRepoWithFakeDb(activityHandlers(null));
    assert.equal(await repo.getActivity('nope'), null);
  });

  test('hydrate renders a Date activity_date as YYYY-MM-DD', async () => {
    const { repo } = await loadRepoWithFakeDb(
      activityHandlers({ ...ACTIVITY_ROW, activity_date: new Date('2026-07-21T00:00:00Z') })
    );
    const [a] = await repo.getActivities({ date: '2026-07-21', status: 'PENDING_REVIEW' });
    assert.equal(a.activityDate, '2026-07-21');
  });

  test('getAssetByTag builds a rfidTag -> asset map', async () => {
    const { repo } = await loadRepoWithFakeDb([
      {
        match: /SELECT rfid_tag, asset_ref, name, category FROM asset/,
        rows: [{ rfid_tag: 'TAG0001', asset_ref: 'A001', name: 'Camera', category: 'Camera' }],
      },
    ]);
    assert.deepEqual(await repo.getAssetByTag(), {
      TAG0001: { assetId: 'A001', name: 'Camera', category: 'Camera' },
    });
  });
});

describe('review actions', () => {
  test('confirmActivity records CONFIRM when keeping the suggested type', async () => {
    const { db, repo } = await loadRepoWithFakeDb(activityHandlers());
    await repo.confirmActivity('ACT-1');
    assert.deepEqual(db.find(/UPDATE activity SET type_confirmed/)[0].params, ['ACT-1', 'Rental']);
    assert.deepEqual(db.find(/INSERT INTO activity_feedback \(activity_id, old_type, new_type/)[0].params,
      ['ACT-1', 'Rental', 'Rental', 'CONFIRM']);
  });

  test('confirmActivity records EDIT_TYPE when the operator overrides', async () => {
    const { db, repo } = await loadRepoWithFakeDb(activityHandlers());
    await repo.confirmActivity('ACT-1', 'Training');
    assert.deepEqual(db.find(/INSERT INTO activity_feedback \(activity_id, old_type, new_type/)[0].params,
      ['ACT-1', 'Rental', 'Training', 'EDIT_TYPE']);
  });

  test('confirm/reject on a missing activity return null and write nothing', async () => {
    const { db, repo } = await loadRepoWithFakeDb(activityHandlers(null));
    assert.equal(await repo.confirmActivity('nope'), null);
    assert.equal(await repo.rejectActivity('nope'), null);
    assert.equal(db.find(/INSERT INTO activity_feedback/).length, 0);
  });

  test('rejectActivity logs REJECT feedback with the suggested type', async () => {
    const { db, repo } = await loadRepoWithFakeDb(activityHandlers());
    await repo.rejectActivity('ACT-1');
    assert.deepEqual(db.find(/INSERT INTO activity_feedback \(activity_id, old_type, action\)/)[0].params,
      ['ACT-1', 'Rental']);
  });
});

describe('splitActivity', () => {
  const twoItems = [ITEM_ROW, { ...ITEM_ROW, assetId: 'A006', assetName: 'Laptop', category: 'IT' }];

  test('errors when the activity is missing, nothing is selected, or all items move', async () => {
    const { repo: missing } = await loadRepoWithFakeDb(activityHandlers(null));
    assert.deepEqual(await missing.splitActivity('nope', ['A001']), { error: 'not found' });

    const { repo } = await loadRepoWithFakeDb(activityHandlers(ACTIVITY_ROW, twoItems));
    assert.deepEqual(await repo.splitActivity('ACT-1', ['A999']), { error: 'no assets selected' });
    assert.deepEqual(await repo.splitActivity('ACT-1', ['A001', 'A006']), { error: 'cannot split all assets out' });
  });

  test('moves the selected items into a new activity and rescores both', async () => {
    const { db, repo } = await loadRepoWithFakeDb([
      { match: /SELECT category, duration_min AS "durationMin"/, rows: [{ category: 'IT', durationMin: 30 }] },
      ...activityHandlers(ACTIVITY_ROW, twoItems),
    ]);
    const r = await repo.splitActivity('ACT-1', ['A006']);

    const [created] = db.find(/INSERT INTO activity \(id, activity_date, upn, gate, type_suggested/);
    const newId = created.params[0];
    assert.ok(newId.startsWith('ACT-1-S'));
    assert.deepEqual(db.find(/UPDATE activity_item SET activity_id=\$1 WHERE activity_id=\$2 AND asset_ref/)[0].params,
      [newId, 'ACT-1', ['A006']]);
    assert.equal(db.find(/UPDATE activity SET type_suggested/).length, 2);
    assert.deepEqual(db.find(/VALUES \(\$1,'SPLIT'\),\(\$2,'SPLIT'\)/)[0].params, ['ACT-1', newId]);
    assert.equal(r.source.id, 'ACT-1');
  });
});

describe('mergeActivities', () => {
  test('needs at least two distinct activities', async () => {
    const { repo } = await loadRepoWithFakeDb(activityHandlers());
    assert.deepEqual(await repo.mergeActivities(['ACT-1']), { error: 'need at least 2 activities' });
    assert.deepEqual(await repo.mergeActivities(['ACT-1', 'ACT-1']), { error: 'need at least 2 activities' });
    assert.deepEqual(await repo.mergeActivities(), { error: 'need at least 2 activities' });
  });

  test('errors when the target activity does not exist', async () => {
    const { repo } = await loadRepoWithFakeDb(activityHandlers(null));
    assert.deepEqual(await repo.mergeActivities(['ACT-1', 'ACT-2']), { error: 'target not found' });
  });

  test('folds items into the target, deletes the others and rescores', async () => {
    const { db, repo } = await loadRepoWithFakeDb([
      { match: /SELECT category, duration_min AS "durationMin"/, rows: [{ category: 'Camera', durationMin: 600 }] },
      ...activityHandlers(),
    ]);
    const r = await repo.mergeActivities(['ACT-1', 'ACT-2', 'ACT-3']);

    assert.deepEqual(r.removed, ['ACT-2', 'ACT-3']);
    assert.deepEqual(db.find(/UPDATE activity_item SET activity_id=\$1 WHERE activity_id=\$2$/).map((c) => c.params),
      [['ACT-1', 'ACT-2'], ['ACT-1', 'ACT-3']]);
    assert.equal(db.find(/DELETE FROM activity WHERE id=\$1/).length, 2);
    assert.equal(db.find(/UPDATE activity SET type_suggested/)[0].params[1], 'Rental'); // Camera + long borrow
  });

  test('rescore is skipped when the target has no items left', async () => {
    const { db, repo } = await loadRepoWithFakeDb([
      { match: /SELECT category, duration_min AS "durationMin"/, rows: [] },
      ...activityHandlers(),
    ]);
    await repo.mergeActivities(['ACT-1', 'ACT-2']);
    assert.equal(db.find(/UPDATE activity SET type_suggested/).length, 0);
  });
});

describe('inventory and summary', () => {
  test('getOutstanding maps rows and normalizes outTs', async () => {
    const { repo } = await loadRepoWithFakeDb([
      {
        match: /FROM movement_log o JOIN asset a/,
        rows: [{ rfidTag: 'TAG0010', assetName: 'Monitor', assetId: 'A010', gate: 'Gate A', upn: 'U1', outTs: new Date('2026-07-21T09:00:00Z') }],
      },
    ]);
    const [row] = await repo.getOutstanding('2026-07-21');
    assert.equal(row.outTs, '2026-07-21T09:00:00.000Z');
  });

  test('getInventory totals on-hand and out across UPNs', async () => {
    const { repo } = await loadRepoWithFakeDb([
      {
        match: /COUNT\(\*\) FILTER \(WHERE m.direction IN/,
        rows: [
          { upn: 'U1', on_hand: '2', out_count: '1' },
          { upn: 'U2', on_hand: '3', out_count: '0' },
        ],
      },
    ]);
    const inv = await repo.getInventory(null);
    assert.equal(inv.total, 5);
    assert.equal(inv.totalOut, 1);
    assert.deepEqual(inv.perUpn[0], { upn: 'U1', onHand: 2, out: 1 });
  });

  test('getSummary combines activity counters with log and outstanding counts', async () => {
    const { repo } = await loadRepoWithFakeDb([
      { match: /FROM activity$/, rows: [{ total: '4', pending: '2', confirmed: '1' }] },
      { match: /FROM movement_log o JOIN asset a/, rows: [{ rfidTag: 'T', assetName: 'n', assetId: 'A', gate: 'G', upn: 'U', outTs: new Date() }] },
      { match: /count\(\*\)::int AS n/, rows: [{ n: 42 }] },
    ]);
    assert.deepEqual(await repo.getSummary('2026-07-21'), {
      rawLogs: 42, total: 4, pending: 2, confirmed: 1, outstanding: 1,
    });
  });
});

describe('asset registry', () => {
  const assetRow = {
    asset_ref: 'A001', rfid_tag: 'TAG0001', upn: 'U1', name: 'Camera', category: 'Camera',
    upn_desc: 'Studio', last_dir: 'OUT', last_gate: 'Gate A', last_ts: new Date('2026-07-21T08:00:00Z'),
    status: 'OUT', total_count: '1',
  };

  test('getAssets clamps paging and passes a LIKE pattern', async () => {
    const { db, repo } = await loadRepoWithFakeDb([{ match: /WITH a AS/, rows: [assetRow] }]);
    const r = await repo.getAssets({ q: 'cam', status: 'OUT', page: 0, pageSize: 500 });
    assert.deepEqual(db.find(/WITH a AS/)[0].params, ['%cam%', 'OUT', 100, 0]);
    assert.equal(r.total, 1);
    assert.equal(r.page, 1);
    assert.equal(r.pageSize, 100);
    assert.equal(r.rows[0].lastTs, '2026-07-21T08:00:00.000Z');
  });

  test('getAssets ignores an unsupported status filter and defaults paging', async () => {
    const { db, repo } = await loadRepoWithFakeDb([{ match: /WITH a AS/, rows: [] }]);
    const r = await repo.getAssets({ status: 'BROKEN', page: 3 });
    assert.deepEqual(db.find(/WITH a AS/)[0].params, [null, null, 10, 20]);
    assert.equal(r.total, 0);
  });

  test('getAssetDetail returns null for an unknown ref', async () => {
    const { repo } = await loadRepoWithFakeDb([{ match: /FROM asset a LEFT JOIN upn u/, rows: [] }]);
    assert.equal(await repo.getAssetDetail('A999'), null);
  });

  test('getAssetDetail derives status, movement deltas and current activity', async () => {
    const { repo } = await loadRepoWithFakeDb([
      { match: /FROM asset a LEFT JOIN upn u/, rows: [assetRow] },
      {
        match: /SELECT direction, gate, ts FROM movement_log/,
        rows: [
          { direction: 'OUT', gate: 'Gate A', ts: new Date('2026-07-21T08:00:00Z') },
          { direction: 'RETURN', gate: 'Gate A', ts: new Date('2026-07-20T18:00:00Z') },
        ],
      },
      {
        match: /FROM activity_item ai JOIN activity act/,
        rows: [{ id: 'ACT-1', activity_date: new Date('2026-07-21T00:00:00Z'), type_suggested: 'Rental', type_confirmed: 'Training', status: 'CONFIRMED' }],
      },
    ]);
    const a = await repo.getAssetDetail('A001');
    assert.equal(a.status, 'OUT');
    assert.deepEqual(a.movements.map((m) => m.delta), [-1, 1]);
    assert.deepEqual(a.currentActivity, {
      id: 'ACT-1', date: '2026-07-21', type: 'Training', confirmed: true, status: 'CONFIRMED',
    });
  });

  test('an asset with no movements is IN_WAREHOUSE and has no current activity', async () => {
    const { repo } = await loadRepoWithFakeDb([
      { match: /FROM asset a LEFT JOIN upn u/, rows: [{ ...assetRow, last_dir: null }] },
    ]);
    const a = await repo.getAssetDetail('A001');
    assert.equal(a.status, 'IN_WAREHOUSE');
    assert.equal(a.currentActivity, null);
    assert.deepEqual(a.movements, []);
  });
});
