#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_URL="${DATABASE_URL:-postgresql://regear:regear@localhost:5432/regear}"

echo "Applying migrations to $DB_URL"
psql "$DB_URL" -f "$ROOT/backend/migrations/001_init.sql"
psql "$DB_URL" -f "$ROOT/backend/migrations/002_seed.sql"
echo "Done."
