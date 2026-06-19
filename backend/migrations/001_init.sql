-- Reservation slice DDL (subset of schema.sql for standalone backend)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE listing_status AS ENUM (
    'draft', 'active', 'reserved', 'sold', 'delisted'
);

CREATE TYPE reservation_status AS ENUM (
    'active', 'expired', 'converted', 'cancelled'
);

CREATE TABLE stores (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        VARCHAR(16) NOT NULL UNIQUE,
    name        VARCHAR(128) NOT NULL,
    region      VARCHAR(64) NOT NULL DEFAULT 'us-east',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email       VARCHAR(255) NOT NULL UNIQUE,
    role        VARCHAR(32) NOT NULL DEFAULT 'buyer',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE units (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES stores(id),
    category        VARCHAR(64) NOT NULL,
    serial_number   VARCHAR(128) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, serial_number)
);

CREATE TABLE listings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id     UUID NOT NULL UNIQUE REFERENCES units(id),
    price_cents INTEGER NOT NULL CHECK (price_cents > 0),
    status      listing_status NOT NULL DEFAULT 'draft',
    title       VARCHAR(256) NOT NULL,
    category    VARCHAR(64) NOT NULL,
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
    CONSTRAINT reservations_expires_after_create CHECK (expires_at > created_at)
);

CREATE UNIQUE INDEX idx_reservations_idempotency ON reservations (idempotency_key);

CREATE UNIQUE INDEX idx_reservations_one_active_per_listing
    ON reservations (listing_id)
    WHERE status = 'active';

CREATE INDEX idx_listings_category_active
    ON listings (category, price_cents, listed_at DESC)
    WHERE status = 'active';

CREATE INDEX idx_reservations_active_expiry
    ON reservations (expires_at)
    WHERE status = 'active';
