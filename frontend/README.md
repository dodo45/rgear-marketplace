# ReGear Frontend — Listings Page

React + TypeScript slice for browsing and reserving marketplace listings.

## Prerequisites

- Node 20+
- Backend API running on `http://localhost:8000` (see `../backend/README.md`)

## Setup

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173

## Tests

```bash
npm test
```

Uses Vitest + React Testing Library + MSW to mock the API. Covers:

- Optimistic reserve rollback on network failure
- Idempotent retry (same `idempotency_key` on transient error)
- Already-reserved (`409`) messaging

## Data fetching: React Query

**Why TanStack Query:** The listings page has filter-driven refetches, mutation side-effects, and retry semantics. React Query gives us cache keys per filter set, `placeholderData` to avoid flicker on pagination, automatic request deduplication, and `onMutate`/`onError` hooks for optimistic updates without bespoke state machines. SWR would work for reads but offers weaker mutation ergonomics; RTK Query adds Redux overhead we don't need for a single page.

## Countdown timer choice

Reservations use a **local `setInterval` timer** keyed off `expires_at` from the reserve response. Server-push (websockets/SSE) isn't justified for a 30-minute checkout window on a single page — the expiry time is known at reserve time and drift of ±1s is acceptable. We invalidate the listings query on mutation settle so server state reconciles on the next fetch.

## Performance at 50k rows

Not implemented here, but the plan:

- **Virtualized list** (`@tanstack/react-virtual`) — render only visible rows
- **Server-side pagination** — already in place; never load 50k rows client-side
- **Debounced filters** — wait 300ms before refetch on price inputs
- **Prefetch next page** — `queryClient.prefetchQuery` on pagination hover

## Design system vs page-local

| Extract to design system | Keep page-local |
|--------------------------|-----------------|
| `Button`, `Banner`, `Table` primitives | `ListingRow` reserve/countdown logic |
| Form field (`Label` + `Select` + `Input`) | `ListingFilters` filter state wiring |
| Price formatter, status badge | `useReserveListing` optimistic mutation |
| Pagination control | `localReservations` map for buyer-specific countdown |

The design system layer would own visual tokens and accessible primitives; this page owns reservation workflow state that is not reused elsewhere yet.
