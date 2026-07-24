# RFID Movement Auto Grouping — Sample MVP

Auto-groups RFID movement logs into **Activities**, suggests an activity type with a
confidence score, and lets an operator **Review → Confirm → Edit**. Design docs in
[`Docs/`](./Docs) — start at [`Docs/README.md`](./Docs/README.md); the core algorithm write-up is [`Docs/03-Grouping-Engine.md`](./Docs/03-Grouping-Engine.md).

## Architecture

```
Readers ─POST /ingest─▶ Kafka(topic: movement-logs) ─▶ Consumer ─▶ Postgres(movement_log)
                                                                          │
   POST /grouping/run ─▶ read logs from Postgres ─▶ runPipeline ─▶ Postgres(activity)
   React UI ◀── REST API ◀── Postgres
```

- **Backend:** NodeJS + Express (`/backend`) — pipeline: dedup → pairing (OUT/RETURN/IN) →
  sessionize → suggest type. Kafka (kafkajs) for ingest, PostgreSQL (pg) as main store.
- **Frontend:** React + Vite (`/frontend`) — activity review board (proxies `/api` → :4000).
- **Infra:** `docker-compose.yml` runs **PostgreSQL 16** + **Kafka (KRaft, no Zookeeper)** +
  **Kafka UI** (web dashboard at http://localhost:8080).

## Observing Kafka

- **Kafka UI** — open http://localhost:8080 after `docker compose up -d`. Inspect the
  `movement-logs` topic, live messages, partitions/offsets, and consumer-group lag.
- **Backend console** — the in-process consumer logs each message it persists:
  `[kafka] #12 movement-logs[p0]@11 TAG0006 OUT @ Gate A`.

## Run

```bash
# 1) Infra (Postgres + Kafka) in Docker
docker compose up -d

# 2) Backend — `npm start` auto-runs `db:up` (Docker) + migrate, then serves
#    API AND the Kafka consumer in one process.
cd backend
cp .env.example .env
npm install
npm start              # REST API + consumer on http://localhost:4000

# 3) Feed sample logs through Kafka, then group them (new terminal)
cd backend
npm run seed:produce               # readers -> Kafka -> consumer -> Postgres
curl -X POST "http://localhost:4000/api/grouping/run?date=2026-07-21"

# 4) Frontend
cd ../frontend
npm install
npm run dev            # http://localhost:5173
```

Open http://localhost:5173.

## Tests — rule-based scenarios

```bash
cd backend && npm test
```

`test/scenarios.test.js` proves the rule engine resolves every emergent scenario
(pure pipeline, no infra needed):

| # | Scenario | Asserts |
|---|---|---|
| S1 / S1b | Duplicate reads (EC1) | collapse within window; keep outside window |
| S2 | Missing RETURN (EC2) | pair stays OPEN → reported outstanding |
| S3 / S3b | Late join (EC3) | gap > threshold splits; within threshold stays |
| S4 | Different gates (EC4) | same time, different gate → separate activities |
| S5 | Cross-day (EC5) | OUT day1 + RETURN day2 pair up; dated by OUT day |
| S6 | Orphan RETURN | RETURN with no OUT flagged, no crash |
| S7 | Group by UPN | same gate/time, different UPN → separate |
| S8 | Type suggestion | camera kit → Rental; IT → Internal Usage |
| S9 | Mixed box | duplicate+OUT+RETURN+orphan+missing all bucketed |

### Unit tests

The rest of the suite runs without Postgres or Kafka — `src/db/pool.js` and
`src/kafka/client.js` are module-mocked (hence `--experimental-test-module-mocks`
in the `test` script):

| File | Covers |
|---|---|
| `test/repo.test.js` | `src/repo.js` — SQL/params issued and row → API shape mapping |
| `test/exceptions.test.js` | pairing exceptions (unknown tag, double-out, orphan) + purpose-event linking |
| `test/generate.test.js` | demo log/anomaly generators |
| `test/kafkaProducer.test.js`, `test/kafkaConsumer.test.js` | publish keying, producer reuse, message persistence |
| `test/config.test.js` | env + `.env` resolution (child process per case) |

```bash
cd backend && npm run test:coverage
```

## API

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/movements/ingest` | Publish logs to Kafka (readers) |
| POST | `/api/grouping/run?date=` | Read logs from Postgres → group → persist |
| GET  | `/api/activities?date=&status=` | Draft/confirmed activities |
| GET  | `/api/activities/:id` | Activity detail |
| POST | `/api/activities/:id/confirm` | Confirm (`{ "type": "Rental" }`) |
| POST | `/api/activities/:id/reject` | Reject |
| GET  | `/api/movements/outstanding` | Assets out without a return |
| GET  | `/api/summary` | Counts |

## Notes
- Backend runs on the **host**; Postgres + Kafka run in **Docker** (Kafka advertises
  `localhost:9092`). Ingest is **idempotent** (`ingest_key = tag|gate|dir|ts`) so replays
  don't duplicate rows.
- Production hardening (daily partitioning, stream processing, ML suggester) is described
  in `Docs/06-Performance-Caching.md` §4.
