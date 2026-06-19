-- ReGear core schema (PostgreSQL 15+)
-- See design.md for entity semantics.

-- ---------------------------------------------------------------------------
-- ENUMs
-- ---------------------------------------------------------------------------

CREATE TYPE lifecycle_state AS ENUM (
    'procured', 'inspected', 'refurbished', 'priced', 'listed', 'reserved', 'sold', 'returned'
);

CREATE TYPE listing_status AS ENUM (
    'draft', 'active', 'reserved', 'sold', 'delisted'
);

CREATE TYPE reservation_status AS ENUM (
    'active', 'expired', 'converted', 'cancelled'
);

CREATE TYPE condition_grade AS ENUM ('A', 'B', 'C', 'D', 'FOR_PARTS');
-- condition_grade column added via zero-downtime migration (see bottom)

-- ---------------------------------------------------------------------------
-- Core tables
-- ---------------------------------------------------------------------------

CREATE TABLE stores (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        VARCHAR(16) NOT NULL UNIQUE,  -- immutable after create
    name        VARCHAR(128) NOT NULL,
    region      VARCHAR(64) NOT NULL,
    timezone    VARCHAR(64) NOT NULL DEFAULT 'America/New_York',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email       VARCHAR(255) NOT NULL UNIQUE,
    role        VARCHAR(32) NOT NULL,  -- 'buyer', 'ops_agent', 'inspector', 'manager'
    store_id    UUID REFERENCES stores(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE units (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES stores(id),
    category        VARCHAR(64) NOT NULL,
    serial_number   VARCHAR(128) NOT NULL,  -- immutable
    lifecycle_state lifecycle_state NOT NULL DEFAULT 'procured',
    procured_at     TIMESTAMPTZ NOT NULL DEFAULT now(),  -- immutable
    version         INTEGER NOT NULL DEFAULT 1,  -- optimistic locking for ops writes
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, serial_number)
);

CREATE TABLE inspections (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id         UUID NOT NULL REFERENCES units(id),
    inspector_id    UUID NOT NULL REFERENCES users(id),
    checklist_json  JSONB NOT NULL DEFAULT '{}',
    passed          BOOLEAN NOT NULL,
    notes           TEXT,
    completed_at    TIMESTAMPTZ NOT NULL DEFAULT now()  -- immutable record
);

CREATE TABLE listings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id     UUID NOT NULL UNIQUE REFERENCES units(id),  -- 1:1 immutable link
    price_cents INTEGER NOT NULL CHECK (price_cents > 0),
    status      listing_status NOT NULL DEFAULT 'draft',
    title       VARCHAR(256) NOT NULL,
    description TEXT,
    category    VARCHAR(64) NOT NULL,  -- denormalized from unit for search
    listed_at   TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reservations (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    listing_id       UUID NOT NULL REFERENCES listings(id),
    buyer_id         UUID NOT NULL REFERENCES users(id),
    idempotency_key  VARCHAR(128) NOT NULL,
    status           reservation_status NOT NULL DEFAULT 'active',
    expires_at       TIMESTAMPTZ NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (idempotency_key),
    -- Only one active reservation per listing at a time (partial unique index below)
    CONSTRAINT reservations_expires_after_create CHECK (expires_at > created_at)
);

CREATE TABLE orders (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    buyer_id        UUID NOT NULL REFERENCES users(id),
    listing_id      UUID NOT NULL REFERENCES listings(id),
    reservation_id  UUID UNIQUE REFERENCES reservations(id),
    total_cents     INTEGER NOT NULL,
    status          VARCHAR(32) NOT NULL DEFAULT 'pending',
    placed_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Indexes (day one)
-- ---------------------------------------------------------------------------

-- Marketplace search: filter by category + price on active listings, sort by recency
CREATE INDEX idx_listings_category_active
    ON listings (category, price_cents, listed_at DESC)
    WHERE status = 'active';
-- ^ Used when search filters category + price range on active listings

-- Ops dashboard: units stuck in inspected state
CREATE INDEX idx_units_inspected_stuck
    ON units (lifecycle_state, store_id, updated_at)
    WHERE lifecycle_state = 'inspected';
-- ^ Partial index for "inspected > 48h grouped by store" dashboard query

-- Reservation expiry sweep
CREATE INDEX idx_reservations_active_expiry
    ON reservations (expires_at)
    WHERE status = 'active';
-- ^ Partial index: worker scans only active reservations past expires_at

-- One active reservation per listing (concurrency guarantee)
CREATE UNIQUE INDEX idx_reservations_one_active_per_listing
    ON reservations (listing_id)
    WHERE status = 'active';
-- ^ Prevents double-booking even if app logic races

-- Idempotency replay
CREATE UNIQUE INDEX idx_reservations_idempotency
    ON reservations (idempotency_key);
-- ^ Fast lookup for retry; returns prior reservation without double insert

-- Listing row lock path (detail + reserve)
CREATE INDEX idx_listings_id_status ON listings (id, status);
-- ^ PK already covers id; composite helps filter-not-found early in plans

-- Unit → listing join for ops views
CREATE INDEX idx_listings_unit_id ON listings (unit_id);
-- ^ 1:1 but explicit for join plans from units side

-- ---------------------------------------------------------------------------
-- Migration strategy: add condition_grade ENUM to 50M-row units table
-- ---------------------------------------------------------------------------
--
-- Goal: zero-downtime add of condition_grade to units (~50M rows).
-- Estimated wall time: 2-4 hours for backfill at 50M rows (10k rows/batch, ~2s/batch).
-- Rollback: DROP COLUMN is instant; no data dependency until app code reads it.
--
-- 1. Type already defined above: condition_grade AS ENUM ('A','B','C','D','FOR_PARTS')
-- 2. ALTER TABLE units ADD COLUMN condition_grade condition_grade NULL;
--    -- NULL is valid for all existing rows; no table rewrite on PG 11+ for nullable add.
-- 3. Deploy app code that WRITES condition_grade on new inspections but READS with
--    COALESCE(condition_grade, 'B') default for display until backfill completes.
-- 4. Backfill in batches: UPDATE units SET condition_grade = 'B'
--    WHERE condition_grade IS NULL AND id > $cursor ORDER BY id LIMIT 10000;
--    -- Run off-peak via cron job; 10k rows/batch keeps locks short (~seconds).
-- 5. After backfill verified (SELECT COUNT(*) WHERE condition_grade IS NULL = 0),
--    ALTER TABLE units ALTER COLUMN condition_grade SET DEFAULT 'B';
--    ALTER TABLE units ALTER COLUMN condition_grade SET NOT NULL;
--    -- SET NOT NULL with a known default is fast (no per-row check once NULL-free).
-- 6. Add idx only if filtered queries need it:
--    CREATE INDEX CONCURRENTLY idx_units_condition ON units (condition_grade)
--    WHERE lifecycle_state IN ('priced','listed','reserved');
--
-- Total wall time: ~hours for backfill at 50M rows; zero user-facing downtime.

-- ---------------------------------------------------------------------------
-- Query 1: Marketplace search — available listings, category X, price Y–Z, page 3
-- ---------------------------------------------------------------------------
-- Assumes page_size = 24, page 3 → OFFSET 48
-- Index used: idx_listings_category_active (category, price_cents, listed_at DESC)

/*
SELECT l.id, l.title, l.price_cents, l.category, l.listed_at, s.name AS store_name
FROM listings l
JOIN units u ON u.id = l.unit_id
JOIN stores s ON s.id = u.store_id
WHERE l.status = 'active'
  AND l.category = :category
  AND l.price_cents BETWEEN :min_price AND :max_price
ORDER BY l.listed_at DESC
LIMIT 24 OFFSET 48;
*/

-- ---------------------------------------------------------------------------
-- Query 2: Ops dashboard — units stuck in Inspected > 48 hours, grouped by store
-- ---------------------------------------------------------------------------
-- Index used: idx_units_inspected_stuck (lifecycle_state, store_id, updated_at)

/*
SELECT s.code, s.name, COUNT(*) AS stuck_count
FROM units u
JOIN stores s ON s.id = u.store_id
WHERE u.lifecycle_state = 'inspected'
  AND u.updated_at < now() - INTERVAL '48 hours'
GROUP BY s.id, s.code, s.name
ORDER BY stuck_count DESC;
*/

-- ---------------------------------------------------------------------------
-- Query 3: Reservation expiry sweep — active reservations older than 30 minutes
-- ---------------------------------------------------------------------------
-- Index used: idx_reservations_active_expiry (expires_at) WHERE status = 'active'

/*
SELECT r.id, r.listing_id, r.buyer_id, r.expires_at
FROM reservations r
WHERE r.status = 'active'
  AND r.expires_at < now();
*/
