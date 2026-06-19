# ReGear Take-Home — Inventory & Listings

Tech Lead assignment for ReGear's Inventory & Listings product area. Category exemplar: **cameras & lenses**.

## Structure

```
regear-takehome/
├── design.md          # System design (architecture, ER, APIs, scaling, ADRs)
├── schema.sql         # PostgreSQL DDL, indexes, migration note, queries
├── backend/           # FastAPI reservation endpoint + tests
├── frontend/          # React listings page + tests
└── README.md          # This file
```

## Quick start

### 1. Database + API

```bash
# Start Postgres
docker compose up -d db

# Apply schema + sample listings
chmod +x scripts/setup-db.sh
./scripts/setup-db.sh

# API
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export DATABASE_URL=postgresql://regear:regear@localhost:5432/regear
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

### 3. Tests

```bash
# Backend (requires Docker for testcontainers)
cd backend && pytest -v

# Frontend
cd frontend && npm test
```

## Deliverables summary

| # | Deliverable | Location |
|---|-------------|----------|
| 1 | System design doc | [`design.md`](./design.md) |
| 2 | PostgreSQL schema + queries | [`schema.sql`](./schema.sql) |
| 3 | Reservation API slice | [`backend/`](./backend/) |
| 4 | Listings UI slice | [`frontend/`](./frontend/) |

## Key design decisions

- **Modular monolith** (Django ops + FastAPI catalog) sharing Postgres — see ADRs in `design.md`
- **Reservation concurrency:** `SELECT FOR UPDATE` + partial unique index on active reservations
- **Idempotency:** unique `idempotency_key` column, replay returns `200` with same body
- **Frontend:** React Query for cache/mutations; local timer for 30-min countdown

## What I'd do differently with more time

- **WebSocket or SSE for real-time reservation status** instead of polling -- buyers on the detail page would see reservation countdown and availability changes pushed to them instantly, reducing stale-state conflicts.
- **OpenSearch integration for full-text search with facets** -- the current Postgres `WHERE` filters work for the prototype, but faceted search (brand, condition grade, price buckets) with relevance ranking needs a dedicated search engine.
- **Rate limiting on the reserve endpoint** -- a token-bucket limiter per buyer ID would prevent a single client from spamming reservation attempts during flash sales and exhausting database connections.
- **Structured logging with correlation IDs** -- every request gets a trace ID propagated through service calls, making distributed tracing and incident debugging practical at scale.
- **E2E tests with Playwright for the reservation flow** -- the current test suite covers API integration; browser-level tests would catch UI timing bugs around the 30-minute countdown and optimistic UI updates.
- **Database connection pooling with PgBouncer** -- the app-level pool works for a single instance, but multiple deployment replicas need a centralized connection pooler to stay within Postgres connection limits.

## Time estimate

| Section | Hours |
|---------|-------|
| System design | ~3.5 |
| Schema + queries | ~1.5 |
| Backend slice | ~2 |
| Frontend slice | ~2 |
| **Total** | **~9** |
