# ReGear Inventory & Listings — System Design

**Author:** Tech Lead, Inventory & Listings  
**Scope:** Scale from ~30k units/month to 200k units/month in 18 months  
**Category exemplar:** Cameras & lenses (unique serial-tracked units)

---

## 1. High-Level Architecture

ReGear operates two traffic profiles with different SLOs:

| Surface | Users | Latency target | Consistency |
|---------|-------|----------------|-------------|
| Customer marketplace | Buyers, search bots | p99 < 200ms reads | Eventual for search; strong for checkout |
| Ops tooling | Intake, inspectors, store managers | p99 < 500ms | Strong per-unit writes |

We start with a **modular monolith** (Django for ops + FastAPI for marketplace reads/writes) sharing one PostgreSQL primary, with clear module boundaries so we can extract hot paths later.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              Clients                                        │
│   React Ops App          React/Next Marketplace          Mobile App         │
└────────────┬──────────────────────┬──────────────────────────┬────────────┘
             │                      │                          │
             ▼                      ▼                          ▼
┌────────────────────┐   ┌─────────────────────┐   ┌─────────────────────────┐
│  Ops API (Django)  │   │ Catalog API (FastAPI)│   │  Checkout API (FastAPI) │
│  intake, inspect,  │   │ listings, search,    │   │  reserve, cart, order   │
│  refurb, pricing   │   │ detail, facets       │   │                         │
└─────────┬──────────┘   └──────────┬──────────┘   └────────────┬────────────┘
          │                         │                            │
          │         ┌───────────────┴───────────────┐            │
          │         ▼                               ▼            │
          │   ┌───────────┐                 ┌──────────────┐     │
          └──►│ PostgreSQL │◄────────────────│  Redis       │◄────┘
              │  (primary +│                 │  cache,      │
              │  2 replicas)│                 │  idempotency │
              └─────┬─────┘                 └──────────────┘
                    │
          ┌─────────┴─────────┐
          ▼                   ▼
   ┌─────────────┐    ┌──────────────┐
   │  SQS / SNS  │    │  OpenSearch  │
   │  async jobs │    │  (listing    │
   │             │    │   search)    │
   └──────┬──────┘    └──────────────┘
          ▼
   ┌──────────────────────────────────────┐
   │ Workers: reservation expiry,         │
   │ search index sync, image processing, │
   │ pricing rules, outbound webhooks     │
   └──────────────────────────────────────┘

Third-party: Stripe (payments), CloudFront + S3 (media), SendGrid (email),
             Cognito (customer auth), internal SSO (ops auth)
```

**Write path:** Ops mutations go through Django ORM → Postgres with audit log. Listing publish and reservation go through FastAPI with explicit transactions and row locks on hot rows.

**Read path:** Marketplace listing search hits OpenSearch (synced from Postgres via CDC/outbox). Detail pages and reservation status read Postgres primary or replica depending on staleness tolerance.

**Async:** Reservation expiry sweep, search index updates, image resize, and pricing recalculation run on SQS-backed workers. A dead-letter queue captures poison messages.

---

## 2. Core Data Model

### Entity relationships

```
┌──────────┐       ┌─────────────┐       ┌─────────┐
│  Store   │──1:N──│    Unit     │──1:1──│Listing  │
└──────────┘       └──────┬──────┘       └────┬────┘
                          │1:N                │1:N
                          ▼                   ▼
                   ┌─────────────┐      ┌──────────────┐
                   │ Inspection  │      │ Reservation  │
                   └─────────────┘      └──────┬───────┘
                                               │0:1
┌──────────┐       ┌─────────┐                ▼
│   User   │──1:N──│  Order  │◄───────────────┘
└──────────┘       └─────────┘
```

### Entities (key fields)

| Entity | Key fields | Mutable? | Rationale |
|--------|-----------|----------|-----------|
| **Unit** | `id`, `store_id`, `category`, `serial_number`, `lifecycle_state`, `condition_grade`, `procured_at` | `lifecycle_state`, `condition_grade` mutable; `serial_number`, `procured_at` immutable | Serial and procurement facts are audit anchors; state transitions are workflow-driven |
| **Inspection** | `id`, `unit_id`, `inspector_id`, `checklist_json`, `passed`, `notes`, `completed_at` | Immutable after `completed_at` set | Inspection is a legal/QA record; corrections = new inspection row |
| **Listing** | `id`, `unit_id`, `price_cents`, `status`, `listed_at`, `title`, `description` | `price_cents`, `status`, copy fields mutable; `unit_id` immutable | Price/status change with merchandising; unit association never changes |
| **Reservation** | `id`, `listing_id`, `buyer_id`, `idempotency_key`, `status`, `expires_at`, `created_at` | `status` mutable (`active`→`expired`/`converted`); keys immutable | Expiry/conversion are lifecycle; buyer and key must not change |
| **Order** | `id`, `buyer_id`, `listing_id`, `reservation_id`, `total_cents`, `status`, `placed_at` | `status` mutable; monetary fields immutable post-placement | Order is financial record |
| **User** | `id`, `email`, `role`, `store_id` (nullable) | Profile fields mutable; `id` immutable | Standard identity |
| **Store** | `id`, `code`, `name`, `region`, `timezone` | `name`, ops metadata mutable; `code` immutable | Store code is referenced in barcodes/labels |

**Lifecycle states (Unit):** `procured` → `inspected` → `refurbished` → `priced` → `listed` → `reserved` → `sold` | `returned`

Listing `status`: `draft`, `active`, `reserved`, `sold`, `delisted`

Reservation `status`: `active`, `expired`, `converted`, `cancelled`

---

## 3. API Surface (8 endpoints)

| Method | Path | Purpose | Auth / concurrency |
|--------|------|---------|-------------------|
| `POST` | `/ops/units` | Intake agent creates unit at store | Ops JWT; store-scoped RBAC |
| `PATCH` | `/ops/units/{id}/lifecycle` | Advance unit state (inspect → refurbish) | Ops JWT; optimistic lock via `version` column |
| `POST` | `/ops/listings` | Publish priced unit to marketplace | Ops JWT; transaction links unit `listed` + listing `active` |
| `GET` | `/listings` | Paginated marketplace search | Public; cache 30s; `ETag` per filter set |
| `GET` | `/listings/{id}` | Detail page | Public; cache 60s; bypass cache if `?buyer_id=` for reservation overlay |
| `POST` | `/listings/{id}/reserve` | Hold unit 30 min for checkout | Customer JWT; **`SELECT FOR UPDATE` on listing**; idempotency key required |
| `POST` | `/orders` | Convert reservation to order | Customer JWT; idempotent; verifies reservation `active` + unexpired |
| `GET` | `/ops/dashboard/stuck-units` | Units in `inspected` > 48h by store | Ops JWT; read replica OK |

**Reservation endpoint contract (highlight):**

- `201` — new reservation created
- `200` — idempotent replay (same `idempotency_key`)
- `404` — listing not found
- `409` — active reservation held by another buyer
- `422` — listing not in `active` status (sold, delisted, draft)

---

## 3b. Reservation Sequence

The `POST /listings/{id}/reserve` endpoint follows this flow within a single database transaction:

1. Look up existing reservation by `idempotency_key`; if found and matches buyer + listing, return `200` (idempotent replay).
2. `SELECT FOR UPDATE` on the listing row to acquire a row-level lock and verify `status = 'active'`; return `404` or `422` if not reservable.
3. Check for an active reservation on this listing (also locked via `FOR UPDATE`); if one exists and is expired, mark it `expired` and release the listing; if active and held by another buyer, return `409`.
4. `INSERT` the new reservation inside a savepoint (to survive `UniqueViolation` from the partial unique index race); `UPDATE` listing status to `reserved`.
5. Commit and return `201` with the reservation details and `expires_at` (30 minutes from now).

---

## 4. Scaling Plan (~7× in 18 months)

### Rough numbers

| Metric | Today | Target (18 mo) |
|--------|-------|----------------|
| Units ingested | 30k/mo → ~360k/yr | 200k/mo → ~2.4M/yr |
| Active listings | ~80k rows | ~500k rows |
| Cumulative units table | ~1.5M rows | ~10M rows (18 mo); ~50M in 5 yr |
| Marketplace search QPS | ~50 peak | ~350 peak |
| Reservation QPS | ~5 peak | ~40 peak (flash sales) |
| Storage (DB) | ~200 GB | ~1.2 TB |

### What breaks first

1. **Postgres listing search** — `WHERE category AND price BETWEEN` with `ORDER BY listed_at` on 500k+ rows will saturate CPU on the primary. *Fix:* OpenSearch for faceted search; Postgres for detail + transactional paths only.

2. **Reservation row contention** — Hot listings (limited-run cameras) create `FOR UPDATE` queues. *Fix:* Keep lock scope to single listing row (already minimal); add Redis-assisted "reservation token" only if p99 > 100ms; partition nothing yet.

3. **Ops write amplification** — 200k units/mo × ~5 state transitions = 1M writes/mo to `units` + inspection rows. *Fix:* Read replicas for dashboards; keep writes on primary; archive completed inspections to cold storage after 2 years.

4. **Image/media pipeline** — 200k units × 8 photos = 1.6M uploads/mo. *Fix:* S3 + async Lambda resize; never block listing publish on image processing.

### Introduce when

| Technique | When | Where |
|-----------|------|-------|
| Read replicas | Month 3 | Ops dashboards, `GET /listings/{id}` |
| Redis cache | Month 1 | Listing detail, category facet counts |
| OpenSearch | Month 6 | `GET /listings` search |
| Async (SQS) | Month 1 | Reservation expiry, index sync |
| PgBouncer | Month 3 | Connection pooling in front of Postgres; at 200k units/month with multiple app instances, connection count will exceed Postgres's default `max_connections` without a pooler |
| Service split | Month 12+ | Extract Checkout API if deploy cadence conflicts with Ops |

---

## 5. Architecture Decision Records

### ADR-1: Modular monolith now, not microservices

**Decision:** Ship Django + FastAPI as two deployable apps sharing one database, not 6 microservices.

**Context:** Team size ~8 engineers; domain is cohesive; 7× growth is I/O-bound before it is organizational-bound.

**Consequences:** Faster iteration, simpler transactions (reservation + unit state in one DB). We accept deploy coupling and enforce module boundaries via import linting. Extraction trigger: independent scaling need *or* >15 engineers touching same deploy.

---

### ADR-2: OpenSearch for marketplace search; Postgres for reservations

**Decision:** Move faceted listing search to OpenSearch; keep reservation and inventory authoritative in Postgres.

**Context:** Search needs relevance ranking, aggregations, and tolerates 1–3s index lag. Reservations need ACID and row-level locking.

**Consequences:** Operational complexity (index sync, dual-write avoidance via outbox). We avoid Redis-as-primary-store for reservations because expiry + order conversion must be atomic with listing status. Postgres `FOR UPDATE` is simpler and sufficient to ~100 reservation QPS per hot SKU.

---

### ADR-3: Idempotency keys persisted in Postgres, not Redis-only

**Decision:** Store `idempotency_key` on the `reservations` table with a unique constraint; return cached response on replay.

**Context:** Mobile clients retry aggressively; duplicate reservations are a trust killer.

**Consequences:** Slightly higher write latency vs Redis, but idempotency survives Redis flush and participates in the same transaction as the reservation insert. Redis caches idempotency responses for 24h as a read accelerator only.

---

## 6. What We'd Defer (first 6 months)

We would **not** build: multi-region active-active, a custom WMS for warehouse slotting, ML-based dynamic pricing, real-time websocket inventory sync to the storefront, or a full event-sourcing replay system. We would also defer extracting microservices and building a native mobile offline-first intake app — the React ops PWA with barcode scanning is enough to validate intake at 200k/mo. Rationale: the critical path to 7× is **search offload, reservation correctness, and ops workflow reliability**; everything else is optimization or novelty without near-term revenue impact. We *would* ship reservation expiry workers, basic OpenSearch, and read replicas because they directly address known scaling breakpoints.
