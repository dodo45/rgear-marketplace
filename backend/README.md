# ReGear Reservation API

FastAPI slice implementing `POST /listings/{listing_id}/reserve` with Postgres row locking, partial unique indexes, and idempotency keys.

## Prerequisites

- Python 3.11+
- Docker (for testcontainers integration tests)

## Setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Run Postgres locally

```bash
# From repo root
docker compose up -d db
../scripts/setup-db.sh   # or: psql $DATABASE_URL -f migrations/001_init.sql -f migrations/002_seed.sql
```

`002_seed.sql` loads six sample listings across cameras, lenses, audio, and tools.

## Start API

```bash
export DATABASE_URL=postgresql://regear:regear@localhost:5432/regear
uvicorn app.main:app --reload --port 8000
```

## Tests

```bash
pytest -v
```

Tests spin up a real Postgres 16 container via testcontainers. They cover:

- Happy-path reservation (`201`)
- Idempotent replay (`200`, same `reservation_id`)
- Concurrent requests (8 threads → exactly 1 success, 7 `409`)
- Expired reservation unblock
- Not found / not reservable error shapes

## Design notes

**Concurrency:** `SELECT … FOR UPDATE` on the listing row serializes competing reserves. A partial unique index (`idx_reservations_one_active_per_listing`) is the database backstop.

**Idempotency:** `idempotency_key` has a unique index; replays short-circuit before locking when the key already exists.

**Expiry:** Checked inline during reserve (lazy expiry). A background worker would run Query 3 from `schema.sql` for sweep + metrics.

## With more time

- Background expiry worker + listing status reconciliation
- OpenAPI client generation for the frontend
- Prometheus metrics on contention rate and reservation latency
- Auth middleware (Cognito JWT) with buyer_id from token, not body
- Rate limiting per buyer on hot listings
