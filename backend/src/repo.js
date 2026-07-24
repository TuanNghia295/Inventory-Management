// PostgreSQL data-access for movement logs and activities.

import { query, withTransaction } from './db/pool.js';
import { suggestType } from './pipeline/suggestType.js';
import { NotFoundError, ValidationError } from './errors.js';
import { validateLog } from './validate.js';

// Re-run the rule-based type suggestion from persisted activity_items.
function clusterFromItems(items) {
  return { pairs: items.map((it) => ({ asset: { category: it.category }, durationMin: it.durationMin })) };
}

async function rescoreActivity(id, q = query) {
  const { rows: items } = await q(
    `SELECT category, duration_min AS "durationMin" FROM activity_item WHERE activity_id=$1`,
    [id]
  );
  if (items.length === 0) return;
  const { type, confidence, scores } = suggestType(clusterFromItems(items));
  // Split/merge re-derives type from item categories -> rule-based source.
  await q(
    `UPDATE activity
     SET type_suggested=$2, confidence=$3, scores=$4,
         type_source='RULE', linked_event_id=NULL,
         type_confirmed=NULL, status='PENDING_REVIEW', reviewed_at=NULL
     WHERE id=$1`,
    [id, type, confidence, JSON.stringify(scores)]
  );
}

// --- Purpose events (business source of activity type) ---
export async function getPurposeEvents(date) {
  // `scanned` = distinct assets of this UPN that went OUT on the event's date
  // (UTC date, matching the pipeline). Used to reconcile expected qty vs actual.
  const { rows } = await query(
    `SELECT pe.id, pe.type, pe.upn, pe.event_date, pe.ref, pe.note, pe.qty,
            (SELECT COUNT(DISTINCT ml.rfid_tag) FROM movement_log ml
             WHERE ml.upn = pe.upn AND ml.direction = 'OUT'
               AND (ml.ts AT TIME ZONE 'UTC')::date = pe.event_date) AS scanned
     FROM purpose_event pe
     WHERE ($1::date IS NULL OR pe.event_date = $1::date)
     ORDER BY pe.event_date, pe.id`,
    [date ?? null]
  );
  return rows.map((r) => {
    const qty = r.qty == null ? null : Number(r.qty);
    const scanned = Number(r.scanned);
    let qtyStatus = null;
    if (qty != null) qtyStatus = scanned === qty ? 'MATCH' : scanned < qty ? 'SHORT' : 'OVER';
    return {
      id: r.id,
      type: r.type,
      upn: r.upn,
      date: r.event_date, // DATE parsed as literal string (see db/pool.js)
      ref: r.ref,
      note: r.note,
      qty,
      scanned,
      qtyStatus,
    };
  });
}

export async function insertPurposeEvent(ev) {
  await query(
    `INSERT INTO purpose_event (id, type, upn, event_date, ref, note, qty)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
    [ev.id, ev.type, ev.upn, ev.date, ev.ref ?? null, ev.note ?? null, ev.qty ?? null]
  );
}

// --- Raw movement logs (written by the Kafka consumer) ---
export async function insertLog(log) {
  validateLog(log);
  const ingestKey = `${log.rfidTag}|${log.gate}|${log.direction}|${log.ts}`;
  await query(
    `INSERT INTO movement_log (rfid_tag, direction, gate, upn, ts, ingest_key)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (ingest_key) DO NOTHING`,
    [log.rfidTag, log.direction, log.gate, log.upn ?? null, log.ts, ingestKey]
  );
}

export async function getLogsByDate(date) {
  const { rows } = await query(
    `SELECT rfid_tag AS "rfidTag", direction, gate, upn, ts
     FROM movement_log
     WHERE ($1::date IS NULL OR ts::date = $1::date)
     ORDER BY ts`,
    [date ?? null]
  );
  return rows.map((r) => ({ ...r, ts: new Date(r.ts).toISOString() }));
}

// --- Persist grouping result (activities + items) ---
export async function saveGrouping(result) {
  // One transaction: a failure part-way through must not leave the pending set
  // deleted-but-not-rebuilt, or activities without their items.
  return withTransaction((q) => persistGrouping(result, q));
}

async function persistGrouping(result, q) {
  // A grouping run re-derives the full current PENDING set from the logs, so
  // clear stale PENDING activities first (keep CONFIRMED/REJECTED as history).
  // Prevents an asset from lingering in superseded pending activities.
  await q(`DELETE FROM activity WHERE status = 'PENDING_REVIEW'`);
  for (const a of result.activities) {
    await q(
      `INSERT INTO activity (id, activity_date, upn, gate, type_suggested, confidence, status, scores, type_source, linked_event_id)
       VALUES ($1,$2,$3,$4,$5,$6,'PENDING_REVIEW',$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET
         type_suggested = EXCLUDED.type_suggested,
         confidence = EXCLUDED.confidence,
         scores = EXCLUDED.scores,
         type_source = EXCLUDED.type_source,
         linked_event_id = EXCLUDED.linked_event_id`,
      [a.id, a.activityDate, a.upn, a.gate, a.typeSuggested, a.confidence,
       JSON.stringify(a.scores), a.typeSource ?? 'RULE', a.linkedEventId ?? null]
    );
    await q(`DELETE FROM activity_item WHERE activity_id = $1`, [a.id]);
    for (const it of a.items) {
      await q(
        `INSERT INTO activity_item
           (activity_id, asset_ref, asset_name, category, out_ts, out_gate, return_ts, return_gate, duration_min, pair_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [a.id, it.assetId, it.assetName, it.category, it.outTs, it.outGate, it.returnTs, it.returnGate, it.durationMin, it.pairStatus]
      );
    }
  }

  // Recompute movement exceptions but PRESERVE resolution state (keyed by sig).
  const sigs = [];
  for (const e of result.exceptions ?? []) {
    const sig = `${e.type}|${e.rfidTag}|${e.ts ?? ''}`;
    sigs.push(sig);
    await q(
      `INSERT INTO movement_exception (type, rfid_tag, asset_ref, asset_name, upn, gate, ts, detail, sig)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (sig) DO UPDATE SET
         asset_ref = EXCLUDED.asset_ref, asset_name = EXCLUDED.asset_name,
         upn = EXCLUDED.upn, gate = EXCLUDED.gate, detail = EXCLUDED.detail`,
      [e.type, e.rfidTag, e.assetRef, e.assetName, e.upn, e.gate, e.ts, e.detail, sig]
    );
  }
  // Drop exceptions no longer detected (underlying data was fixed).
  if (sigs.length) await q(`DELETE FROM movement_exception WHERE sig <> ALL($1)`, [sigs]);
  else await q(`DELETE FROM movement_exception`);
  return result;
}

// Only unresolved exceptions (panel = "cần xử lý").
export async function getExceptions() {
  const { rows } = await query(
    `SELECT sig, type, rfid_tag AS "rfidTag", asset_ref AS "assetRef", asset_name AS "assetName",
            upn, gate, ts, detail
     FROM movement_exception WHERE resolved = false
     ORDER BY ts DESC NULLS LAST, id DESC`
  );
  return rows.map((r) => ({ ...r, ts: r.ts ? new Date(r.ts).toISOString() : null }));
}

export async function resolveException(sig, action = 'ACK', q = query) {
  const { rowCount } = await q(
    `UPDATE movement_exception SET resolved = true, resolved_action = $2, resolved_at = now() WHERE sig = $1`,
    [sig, action]
  );
  if (rowCount === 0) throw new NotFoundError(`exception ${sig} not found`);
  return { ok: true };
}

// Register an unknown tag into the asset master, then resolve its exception.
export async function registerAsset({ rfidTag, name, category, upn, sig }) {
  if (!rfidTag) throw new ValidationError('rfidTag required');
  return withTransaction(async (q) => {
    if (upn) {
      await q(`INSERT INTO upn (upn, description) VALUES ($1,$2) ON CONFLICT (upn) DO NOTHING`,
        [upn, name ?? null]);
    }
    const assetRef = `AX-${rfidTag}`.slice(0, 20);
    const finalName = name || rfidTag;
    const finalCat = category || 'IT';
    await q(
      `INSERT INTO asset (rfid_tag, asset_ref, upn, name, category)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (rfid_tag) DO UPDATE SET
         name = EXCLUDED.name, category = EXCLUDED.category, upn = EXCLUDED.upn`,
      [rfidTag, assetRef, upn ?? null, finalName, finalCat]
    );
    // Immediately upgrade any activity items still showing this tag as Unknown.
    await q(
      `UPDATE activity_item SET asset_ref = $2, asset_name = $3, category = $4
       WHERE category = 'Unknown' AND asset_name = $1`,
      [rfidTag, assetRef, finalName, finalCat]
    );
    if (sig) await resolveException(sig, 'REGISTER', q);
    return { ok: true, assetRef };
  });
}

// Skip (remove) an unknown-tag item from an activity; drop the activity if empty.
export async function skipActivityItem(activityId, tag) {
  return withTransaction(async (q) => {
    const { rowCount } = await q(
      `DELETE FROM activity_item WHERE activity_id = $1 AND asset_name = $2 AND category = 'Unknown'`,
      [activityId, tag]
    );
    if (rowCount === 0) {
      throw new NotFoundError(`no unknown item ${tag} in activity ${activityId}`);
    }
    const { rows } = await q(`SELECT COUNT(*)::int AS n FROM activity_item WHERE activity_id = $1`, [activityId]);
    if (rows[0].n === 0) {
      await q(`DELETE FROM activity WHERE id = $1`, [activityId]);
      return { deleted: true };
    }
    await rescoreActivity(activityId, q);
    return { ok: true, activity: await getActivity(activityId, q) };
  });
}

// Asset master as a { rfidTag -> {assetId,name,category} } map (from DB, incl. registered).
export async function getAssetByTag() {
  const { rows } = await query(`SELECT rfid_tag, asset_ref, name, category FROM asset`);
  const m = {};
  for (const r of rows) m[r.rfid_tag] = { assetId: r.asset_ref, name: r.name, category: r.category };
  return m;
}

// --- Read model for the UI ---
export async function getActivities({ date, status } = {}) {
  const { rows } = await query(
    `SELECT a.*, pe.ref AS linked_event_ref
     FROM activity a LEFT JOIN purpose_event pe ON pe.id = a.linked_event_id
     WHERE ($1::date IS NULL OR a.activity_date = $1::date)
       AND ($2::text IS NULL OR a.status = $2::text)
     ORDER BY a.activity_date, a.id`,
    [date ?? null, status ?? null]
  );
  const out = [];
  for (const a of rows) out.push(await hydrate(a));
  return out;
}

export async function getActivity(id, q = query) {
  const { rows } = await q(
    `SELECT a.*, pe.ref AS linked_event_ref
     FROM activity a LEFT JOIN purpose_event pe ON pe.id = a.linked_event_id
     WHERE a.id = $1`,
    [id]
  );
  return rows[0] ? hydrate(rows[0], q) : null;
}

async function hydrate(a, q = query) {
  const { rows: items } = await q(
    `SELECT asset_ref AS "assetId", asset_name AS "assetName", category,
            out_ts AS "outTs", out_gate AS "outGate",
            return_ts AS "returnTs", return_gate AS "returnGate",
            duration_min AS "durationMin", pair_status AS "pairStatus"
     FROM activity_item WHERE activity_id = $1 ORDER BY id`,
    [a.id]
  );
  return {
    id: a.id,
    activityDate: a.activity_date instanceof Date ? a.activity_date.toISOString().slice(0, 10) : a.activity_date,
    upn: a.upn,
    gate: a.gate,
    typeSuggested: a.type_suggested,
    typeConfirmed: a.type_confirmed,
    confidence: a.confidence,
    scores: a.scores,
    typeSource: a.type_source || 'RULE',
    linkedEventId: a.linked_event_id || null,
    linkedEventRef: a.linked_event_ref || null,
    status: a.status,
    items,
  };
}

export async function confirmActivity(id, type) {
  return withTransaction(async (q) => {
    const a = await getActivity(id, q);
    if (!a) return null;
    const finalType = type || a.typeSuggested;
    const action = type && type !== a.typeSuggested ? 'EDIT_TYPE' : 'CONFIRM';
    await q(
      `UPDATE activity SET type_confirmed=$2, status='CONFIRMED', reviewed_at=now() WHERE id=$1`,
      [id, finalType]
    );
    await q(
      `INSERT INTO activity_feedback (activity_id, old_type, new_type, action) VALUES ($1,$2,$3,$4)`,
      [id, a.typeSuggested, finalType, action]
    );
    return getActivity(id, q);
  });
}

export async function rejectActivity(id) {
  return withTransaction(async (q) => {
    const a = await getActivity(id, q);
    if (!a) return null;
    await q(`UPDATE activity SET status='REJECTED', reviewed_at=now() WHERE id=$1`, [id]);
    await q(
      `INSERT INTO activity_feedback (activity_id, old_type, action) VALUES ($1,$2,'REJECT')`,
      [id, a.typeSuggested]
    );
    return getActivity(id, q);
  });
}

// Split: move selected assets out of an activity into a new one; rescore both.
export async function splitActivity(id, assetIds) {
  return withTransaction(async (q) => {
    const a = await getActivity(id, q);
    if (!a) throw new NotFoundError(`activity ${id} not found`);
    const ids = new Set(assetIds || []);
    const moved = a.items.filter((it) => ids.has(it.assetId));
    const remaining = a.items.filter((it) => !ids.has(it.assetId));
    if (moved.length === 0) throw new ValidationError('no assets selected');
    if (remaining.length === 0) throw new ValidationError('cannot split all assets out');

    const newId = `${id}-S${Date.now().toString(36)}`.slice(0, 60);
    await q(
      `INSERT INTO activity (id, activity_date, upn, gate, type_suggested, confidence, status)
       VALUES ($1,$2,$3,$4,'Other',0,'PENDING_REVIEW')`,
      [newId, a.activityDate, a.upn, a.gate]
    );
    await q(
      `UPDATE activity_item SET activity_id=$1 WHERE activity_id=$2 AND asset_ref = ANY($3)`,
      [newId, id, moved.map((m) => m.assetId)]
    );
    await rescoreActivity(id, q);
    await rescoreActivity(newId, q);
    await q(
      `INSERT INTO activity_feedback (activity_id, action) VALUES ($1,'SPLIT'),($2,'SPLIT')`,
      [id, newId]
    );
    return { source: await getActivity(id, q), created: await getActivity(newId, q) };
  });
}

// Merge: fold all items from other activities into the first; rescore; delete others.
export async function mergeActivities(activityIds) {
  const list = [...new Set(activityIds || [])];
  if (list.length < 2) throw new ValidationError('need at least 2 activities');
  return withTransaction(async (q) => {
    const [target, ...rest] = list;
    const t = await getActivity(target, q);
    if (!t) throw new NotFoundError(`activity ${target} not found`);
    for (const other of rest) {
      await q(`UPDATE activity_item SET activity_id=$1 WHERE activity_id=$2`, [target, other]);
      await q(`INSERT INTO activity_feedback (activity_id, action) VALUES ($1,'MERGE')`, [other]);
      await q(`DELETE FROM activity WHERE id=$1`, [other]);
    }
    await rescoreActivity(target, q);
    return { merged: await getActivity(target, q), removed: rest };
  });
}

export async function getOutstanding(date) {
  // OPEN pairs = OUT logs whose tag has no later RETURN.
  const { rows } = await query(
    `SELECT o.rfid_tag AS "rfidTag", a.name AS "assetName", a.asset_ref AS "assetId",
            o.gate, o.upn, o.ts AS "outTs"
     FROM movement_log o
     JOIN asset a ON a.rfid_tag = o.rfid_tag
     WHERE o.direction = 'OUT'
       AND ($1::date IS NULL OR o.ts::date = $1::date)
       AND NOT EXISTS (
         SELECT 1 FROM movement_log r
         WHERE r.rfid_tag = o.rfid_tag AND r.direction = 'RETURN' AND r.ts > o.ts
       )
     ORDER BY o.ts`,
    [date ?? null]
  );
  return rows.map((r) => ({ ...r, outTs: new Date(r.outTs).toISOString() }));
}

// On-hand inventory per UPN. Semantics: IN/RETURN = +1 (in warehouse), OUT = -1.
// Computed from each asset's LATEST movement (duplicate-read proof, no need for
// an opening balance): on_hand = #assets whose last move is IN/RETURN; out = last move OUT.
export async function getInventory(date) {
  const { rows } = await query(
    `SELECT m.upn,
            COUNT(*) FILTER (WHERE m.direction IN ('IN','RETURN')) AS on_hand,
            COUNT(*) FILTER (WHERE m.direction = 'OUT')            AS out_count
     FROM (
       SELECT DISTINCT ON (rfid_tag) rfid_tag, upn, direction, ts
       FROM movement_log
       WHERE ($1::date IS NULL OR ts::date = $1::date)
       ORDER BY rfid_tag, ts DESC
     ) m
     WHERE m.upn IS NOT NULL
     GROUP BY m.upn
     ORDER BY m.upn`,
    [date ?? null]
  );
  const perUpn = rows.map((r) => ({
    upn: r.upn,
    onHand: Number(r.on_hand),
    out: Number(r.out_count),
  }));
  const total = perUpn.reduce((a, r) => a + r.onHand, 0);
  const totalOut = perUpn.reduce((a, r) => a + r.out, 0);
  return { perUpn, total, totalOut };
}

// --- Asset registry + detail (device info) ---
function assetStatusFrom(lastDir) {
  if (lastDir === 'OUT') return 'OUT';
  return 'IN_WAREHOUSE'; // IN / RETURN / no movement -> in stock
}

// Paginated + searchable device registry. Filters: q (name/ref/upn/tag),
// status (IN_WAREHOUSE|OUT). Returns { rows, total, page, pageSize }.
export async function getAssets({ q, status, page = 1, pageSize = 10 } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const size = Math.min(100, Math.max(1, Number(pageSize) || 10));
  const like = q ? `%${q}%` : null;
  const st = status && (status === 'OUT' || status === 'IN_WAREHOUSE') ? status : null;

  const { rows } = await query(
    `WITH a AS (
       SELECT a.asset_ref, a.rfid_tag, a.upn, a.name, a.category, u.description AS upn_desc,
              m.direction AS last_dir, m.gate AS last_gate, m.ts AS last_ts,
              CASE WHEN m.direction = 'OUT' THEN 'OUT' ELSE 'IN_WAREHOUSE' END AS status
       FROM asset a
       LEFT JOIN upn u ON u.upn = a.upn
       LEFT JOIN LATERAL (
         SELECT direction, gate, ts FROM movement_log ml
         WHERE ml.rfid_tag = a.rfid_tag ORDER BY ts DESC LIMIT 1
       ) m ON true
     )
     SELECT *, COUNT(*) OVER() AS total_count FROM a
     WHERE ($1::text IS NULL OR name ILIKE $1 OR asset_ref ILIKE $1 OR upn ILIKE $1 OR rfid_tag ILIKE $1)
       AND ($2::text IS NULL OR status = $2)
     ORDER BY asset_ref
     LIMIT $3 OFFSET $4`,
    [like, st, size, (p - 1) * size]
  );
  const total = rows[0] ? Number(rows[0].total_count) : 0;
  return {
    rows: rows.map((r) => ({
      assetRef: r.asset_ref,
      rfidTag: r.rfid_tag,
      upn: r.upn,
      upnDesc: r.upn_desc,
      name: r.name,
      category: r.category,
      status: r.status,
      lastDirection: r.last_dir,
      lastGate: r.last_gate,
      lastTs: r.last_ts ? new Date(r.last_ts).toISOString() : null,
    })),
    total,
    page: p,
    pageSize: size,
  };
}

export async function getAssetDetail(ref) {
  const { rows } = await query(
    `SELECT a.asset_ref, a.rfid_tag, a.upn, a.name, a.category, u.description AS upn_desc
     FROM asset a LEFT JOIN upn u ON u.upn = a.upn
     WHERE a.asset_ref = $1 OR a.rfid_tag = $1`,
    [ref]
  );
  if (!rows[0]) return null;
  const a = rows[0];
  const { rows: moves } = await query(
    `SELECT direction, gate, ts FROM movement_log WHERE rfid_tag = $1 ORDER BY ts DESC`,
    [a.rfid_tag]
  );
  const movements = moves.map((m) => ({
    direction: m.direction,
    gate: m.gate,
    ts: new Date(m.ts).toISOString(),
    delta: m.direction === 'OUT' ? -1 : 1, // IN/RETURN = +1, OUT = -1
  }));

  // Latest activity this asset belongs to -> show its (confirmed) type.
  const { rows: acts } = await query(
    `SELECT act.id, act.activity_date, act.type_suggested, act.type_confirmed, act.status
     FROM activity_item ai JOIN activity act ON act.id = ai.activity_id
     WHERE ai.asset_ref = $1 AND act.status <> 'REJECTED'
     ORDER BY (act.status = 'CONFIRMED') DESC, act.reviewed_at DESC NULLS LAST,
              act.activity_date DESC, act.created_at DESC
     LIMIT 1`,
    [a.asset_ref]
  );
  const av = acts[0];
  const currentActivity = av
    ? {
        id: av.id,
        date: av.activity_date instanceof Date ? av.activity_date.toISOString().slice(0, 10) : av.activity_date,
        type: av.type_confirmed || av.type_suggested,
        confirmed: !!av.type_confirmed,
        status: av.status,
      }
    : null;

  return {
    assetRef: a.asset_ref,
    rfidTag: a.rfid_tag,
    upn: a.upn,
    upnDesc: a.upn_desc,
    name: a.name,
    category: a.category,
    status: assetStatusFrom(movements[0]?.direction),
    currentActivity,
    movements,
  };
}

export async function countLogs(date) {
  const { rows } = await query(
    `SELECT count(*)::int AS n FROM movement_log
     WHERE ($1::date IS NULL OR ts::date = $1::date)`,
    [date ?? null]
  );
  return rows[0].n;
}

export async function getSummary(date) {
  const { rows } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE $1::date IS NULL OR activity_date=$1::date) AS total,
       COUNT(*) FILTER (WHERE status='PENDING_REVIEW' AND ($1::date IS NULL OR activity_date=$1::date)) AS pending,
       COUNT(*) FILTER (WHERE status='CONFIRMED' AND ($1::date IS NULL OR activity_date=$1::date)) AS confirmed
     FROM activity`,
    [date ?? null]
  );
  const outstanding = (await getOutstanding(date)).length;
  const rawLogs = await countLogs(date);
  const r = rows[0];
  return {
    rawLogs,
    total: Number(r.total),
    pending: Number(r.pending),
    confirmed: Number(r.confirmed),
    outstanding,
  };
}
