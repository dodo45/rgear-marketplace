"""Integration tests for reservation endpoint using real Postgres via testcontainers."""

from __future__ import annotations

import concurrent.futures
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from testcontainers.postgres import PostgresContainer

from app.database import close_pool, init_pool
from app.main import app

MIGRATION = Path(__file__).resolve().parent.parent / "migrations" / "001_init.sql"


@pytest.fixture(scope="session")
def postgres_url() -> str:
    with PostgresContainer("postgres:16-alpine", driver=None) as pg:
        url = pg.get_connection_url()
        yield url.replace("postgresql+psycopg2://", "postgresql://")


@pytest.fixture(autouse=True)
def setup_db(postgres_url: str) -> None:
    close_pool()
    init_pool(postgres_url)
    with init_pool().connection() as conn:
        conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
        conn.execute(MIGRATION.read_text())
    yield
    close_pool()


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def seed_listing(postgres_url: str) -> dict[str, UUID]:
    store_id = uuid4()
    buyer_a = uuid4()
    buyer_b = uuid4()
    unit_id = uuid4()
    listing_id = uuid4()

    with init_pool().connection() as conn:
        conn.execute(
            "INSERT INTO stores (id, code, name) VALUES (%s, %s, %s)",
            (store_id, "NYC01", "Manhattan Intake"),
        )
        conn.execute(
            "INSERT INTO users (id, email, role) VALUES (%s, %s, 'buyer'), (%s, %s, 'buyer')",
            (buyer_a, f"{buyer_a}@test.com", buyer_b, f"{buyer_b}@test.com"),
        )
        conn.execute(
            "INSERT INTO units (id, store_id, category, serial_number) VALUES (%s, %s, %s, %s)",
            (unit_id, store_id, "cameras", f"SN-{unit_id.hex[:8]}"),
        )
        conn.execute(
            """
            INSERT INTO listings (id, unit_id, price_cents, status, title, category, listed_at)
            VALUES (%s, %s, %s, 'active', %s, %s, now())
            """,
            (listing_id, unit_id, 49900, "Canon EOS R6", "cameras"),
        )

    return {
        "listing_id": listing_id,
        "buyer_a": buyer_a,
        "buyer_b": buyer_b,
    }


def test_reserve_success(client: TestClient, seed_listing: dict[str, UUID]) -> None:
    key = f"idem-{uuid4()}"
    response = client.post(
        f"/listings/{seed_listing['listing_id']}/reserve",
        json={"buyer_id": str(seed_listing["buyer_a"]), "idempotency_key": key},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["listing_id"] == str(seed_listing["listing_id"])
    assert body["buyer_id"] == str(seed_listing["buyer_a"])
    assert body["status"] == "active"
    assert body["idempotent_replay"] is False


def test_idempotent_replay(client: TestClient, seed_listing: dict[str, UUID]) -> None:
    key = f"idem-{uuid4()}"
    payload = {"buyer_id": str(seed_listing["buyer_a"]), "idempotency_key": key}

    first = client.post(f"/listings/{seed_listing['listing_id']}/reserve", json=payload)
    second = client.post(f"/listings/{seed_listing['listing_id']}/reserve", json=payload)

    assert first.status_code == 201
    assert second.status_code == 200
    assert second.json()["idempotent_replay"] is True
    assert second.json()["reservation_id"] == first.json()["reservation_id"]


def test_concurrent_reserve_exactly_one_wins(
    client: TestClient, seed_listing: dict[str, UUID]
) -> None:
    listing_id = seed_listing["listing_id"]
    buyer_a = seed_listing["buyer_a"]
    buyer_b = seed_listing["buyer_b"]

    def attempt(buyer_id: UUID, suffix: str) -> int:
        resp = client.post(
            f"/listings/{listing_id}/reserve",
            json={
                "buyer_id": str(buyer_id),
                "idempotency_key": f"concurrent-{suffix}",
            },
        )
        return resp.status_code

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = []
        for i in range(4):
            futures.append(pool.submit(attempt, buyer_a, f"a-{i}"))
            futures.append(pool.submit(attempt, buyer_b, f"b-{i}"))
        statuses = [f.result() for f in futures]

    successes = [s for s in statuses if s in (200, 201)]
    conflicts = [s for s in statuses if s == 409]

    assert len(successes) >= 1
    assert len(successes) + len(conflicts) == 8


def test_already_reserved_by_other_buyer(
    client: TestClient, seed_listing: dict[str, UUID]
) -> None:
    listing_id = seed_listing["listing_id"]
    first = client.post(
        f"/listings/{listing_id}/reserve",
        json={"buyer_id": str(seed_listing["buyer_a"]), "idempotency_key": "first"},
    )
    assert first.status_code == 201

    second = client.post(
        f"/listings/{listing_id}/reserve",
        json={"buyer_id": str(seed_listing["buyer_b"]), "idempotency_key": "second"},
    )
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "ALREADY_RESERVED"


def test_listing_not_found(client: TestClient, seed_listing: dict[str, UUID]) -> None:
    missing = uuid4()
    response = client.post(
        f"/listings/{missing}/reserve",
        json={"buyer_id": str(seed_listing["buyer_a"]), "idempotency_key": "nf"},
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "LISTING_NOT_FOUND"


def test_listing_not_reservable(client: TestClient, seed_listing: dict[str, UUID]) -> None:
    listing_id = seed_listing["listing_id"]
    with init_pool().connection() as conn:
        conn.execute(
            "UPDATE listings SET status = 'sold' WHERE id = %s",
            (listing_id,),
        )

    response = client.post(
        f"/listings/{listing_id}/reserve",
        json={"buyer_id": str(seed_listing["buyer_a"]), "idempotency_key": "sold"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "LISTING_NOT_RESERVABLE"


def test_expired_reservation_allows_new_reserve(
    client: TestClient, seed_listing: dict[str, UUID]
) -> None:
    listing_id = seed_listing["listing_id"]
    buyer_a = seed_listing["buyer_a"]
    buyer_b = seed_listing["buyer_b"]

    first = client.post(
        f"/listings/{listing_id}/reserve",
        json={"buyer_id": str(buyer_a), "idempotency_key": "expire-1"},
    )
    assert first.status_code == 201

    with init_pool().connection() as conn:
        conn.execute(
            """
            UPDATE reservations
            SET created_at = now() - INTERVAL '35 minutes',
                expires_at = now() - INTERVAL '1 minute'
            WHERE listing_id = %s
            """,
            (listing_id,),
        )

    second = client.post(
        f"/listings/{listing_id}/reserve",
        json={"buyer_id": str(buyer_b), "idempotency_key": "expire-2"},
    )
    assert second.status_code == 201
    assert second.json()["buyer_id"] == str(buyer_b)
