# RFID Movement Auto Grouping — Sample MVP

Auto-groups RFID movement logs into **Activities**, suggests an activity type with a
confidence score, and lets an operator **Review → Confirm → Edit**. See design docs in
[`Docs/`](./Docs) (`Solution.md`, `Database_And_Flow.md`).

> The MVP runs the whole B1–B9 pipeline over an **in-memory store seeded from the sample
> dataset** — no database required. PostgreSQL DDL for production lives in
> `Docs/Database_And_Flow.md`.

## Stack
- **Backend:** NodeJS + Express (`/backend`) — dedup → pairing (OUT/RETURN/IN) → sessionize → suggest type.
- **Frontend:** React + Vite (`/frontend`) — activity review board.

## Run

```bash
# 1) Backend  (http://localhost:4000)
cd backend
npm install
npm start

# 2) Frontend (http://localhost:5173, proxies /api -> :4000)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

## Backend tests
```bash
cd backend && npm test
```
Covers Edge Case 1 (duplicate reads), grouping, type suggestion, Edge Case 2 (missing return).

## API
| Method | Endpoint | Purpose |
|---|---|---|
| GET  | `/api/summary` | Counts (pending/confirmed/outstanding) |
| POST | `/api/grouping/run` | Re-run the pipeline |
| GET  | `/api/activities` | Draft activities (`?date=&status=`) |
| GET  | `/api/activities/:id` | Activity detail |
| POST | `/api/activities/:id/confirm` | Confirm (`{ "type": "Rental" }`) |
| POST | `/api/activities/:id/reject` | Reject |
| GET  | `/api/movements/outstanding` | Assets out without a return |
