-- RFID Movement Auto Grouping - schema (idempotent for the MVP/Docker setup).
-- Production target uses ENUM + daily partitioning (see Docs/Complete_Solution.md §7.3).
-- Here we keep it simple & re-runnable so `npm run migrate` is safe.

CREATE TABLE IF NOT EXISTS asset_category (
  id   SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS upn (
  upn         VARCHAR(20) PRIMARY KEY,
  description VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS gate (
  id   SERIAL PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  type VARCHAR(10) NOT NULL DEFAULT 'OUT'
);

CREATE TABLE IF NOT EXISTS activity_type (
  id   SERIAL PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS asset (
  id        SERIAL PRIMARY KEY,
  rfid_tag  VARCHAR(50) NOT NULL UNIQUE,
  asset_ref VARCHAR(20),
  upn       VARCHAR(20) REFERENCES upn(upn),
  name      VARCHAR(200) NOT NULL,
  category  VARCHAR(100),
  status    VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE'
);
CREATE INDEX IF NOT EXISTS idx_asset_rfid ON asset(rfid_tag);

-- Raw movement logs (production: PARTITION BY RANGE(ts) per day).
CREATE TABLE IF NOT EXISTS movement_log (
  id         BIGSERIAL PRIMARY KEY,
  rfid_tag   VARCHAR(50) NOT NULL,
  direction  VARCHAR(10) NOT NULL,      -- IN | OUT | RETURN
  gate       VARCHAR(50),
  upn        VARCHAR(20),
  ts         TIMESTAMPTZ NOT NULL,
  ingest_key VARCHAR(120) UNIQUE        -- idempotency: tag|gate|dir|ts
);
CREATE INDEX IF NOT EXISTS idx_mlog_ts     ON movement_log(ts);
CREATE INDEX IF NOT EXISTS idx_mlog_tag_ts ON movement_log(rfid_tag, ts);

CREATE TABLE IF NOT EXISTS activity (
  id             VARCHAR(60) PRIMARY KEY,
  activity_date  DATE NOT NULL,
  upn            VARCHAR(20),
  gate           VARCHAR(50),
  type_suggested VARCHAR(50),
  type_confirmed VARCHAR(50),
  confidence     REAL,
  status         VARCHAR(20) NOT NULL DEFAULT 'PENDING_REVIEW',
  scores         JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_activity_date_status ON activity(activity_date, status);

-- Purpose Events: business events (from a separate system) carrying activity
-- PURPOSE. Linked to activities by (upn + date). See Docs/PurposeEvents_Design.md.
CREATE TABLE IF NOT EXISTS purpose_event (
  id         VARCHAR(40) PRIMARY KEY,
  type       VARCHAR(50) NOT NULL,
  upn        VARCHAR(20) NOT NULL,
  event_date DATE NOT NULL,
  ref        VARCHAR(50),
  note       VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS idx_pevent_upn_date ON purpose_event(upn, event_date);
-- Expected quantity on the shipment/phiếu (for quantity reconciliation).
ALTER TABLE purpose_event ADD COLUMN IF NOT EXISTS qty INT;

-- Movement exceptions surfaced during grouping (double-out, orphan return, unknown tag…).
CREATE TABLE IF NOT EXISTS movement_exception (
  id         BIGSERIAL PRIMARY KEY,
  type       VARCHAR(30) NOT NULL,   -- DOUBLE_OUT | ORPHAN_RETURN | UNKNOWN_TAG
  rfid_tag   VARCHAR(50),
  asset_ref  VARCHAR(20),
  asset_name VARCHAR(200),
  upn        VARCHAR(20),
  gate       VARCHAR(50),
  ts         TIMESTAMPTZ,
  detail     VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Resolution state that survives grouping recompute (keyed by stable signature).
ALTER TABLE movement_exception ADD COLUMN IF NOT EXISTS sig VARCHAR(140);
ALTER TABLE movement_exception ADD COLUMN IF NOT EXISTS resolved BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE movement_exception ADD COLUMN IF NOT EXISTS resolved_action VARCHAR(20);
ALTER TABLE movement_exception ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_mexc_sig ON movement_exception(sig);

-- Activity type source: EVENT (linked purpose event) or RULE (rule-based).
ALTER TABLE activity ADD COLUMN IF NOT EXISTS linked_event_id VARCHAR(40);
ALTER TABLE activity ADD COLUMN IF NOT EXISTS type_source VARCHAR(10) DEFAULT 'RULE';

CREATE TABLE IF NOT EXISTS activity_item (
  id           BIGSERIAL PRIMARY KEY,
  activity_id  VARCHAR(60) REFERENCES activity(id) ON DELETE CASCADE,
  asset_ref    VARCHAR(20),
  asset_name   VARCHAR(200),
  category     VARCHAR(100),
  out_ts       TIMESTAMPTZ,
  out_gate     VARCHAR(50),
  return_ts    TIMESTAMPTZ,
  return_gate  VARCHAR(50),
  duration_min INT,
  pair_status  VARCHAR(20)
);
CREATE INDEX IF NOT EXISTS idx_actitem_activity ON activity_item(activity_id);
-- For DBs created before gate columns existed:
ALTER TABLE activity_item ADD COLUMN IF NOT EXISTS out_gate VARCHAR(50);
ALTER TABLE activity_item ADD COLUMN IF NOT EXISTS return_gate VARCHAR(50);

CREATE TABLE IF NOT EXISTS activity_feedback (
  id          BIGSERIAL PRIMARY KEY,
  activity_id VARCHAR(60) REFERENCES activity(id) ON DELETE CASCADE,
  old_type    VARCHAR(50),
  new_type    VARCHAR(50),
  action      VARCHAR(20) NOT NULL,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now()
);
