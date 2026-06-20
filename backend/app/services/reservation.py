"""Reservation business logic with row-level locking and idempotency."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from psycopg import Connection, errors
from psycopg.rows import dict_row

from app.schemas import ErrorBody, ReservationResponse

RESERVATION_TTL = timedelta(minutes=30)


class ReservationError(Exception):
    def __init__(self, status_code: int, error: ErrorBody) -> None:
        self.status_code = status_code
        self.error = error
        super().__init__(error.message)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _row_to_response(row: dict[str, Any], *, idempotent_replay: bool) -> ReservationResponse:
    return ReservationResponse(
        reservation_id=row["id"],
        listing_id=row["listing_id"],
        buyer_id=row["buyer_id"],
        status=row["status"],
        expires_at=row["expires_at"],
        created_at=row["created_at"],
        idempotent_replay=idempotent_replay,
    )


def _fetch_by_idempotency_key(conn: Connection, key: str) -> dict[str, Any] | None:
    row = conn.execute(
        """
        SELECT id, listing_id, buyer_id, status, expires_at, created_at
        FROM reservations
        WHERE idempotency_key = %(key)s
        """,
        {"key": key},
    ).fetchone()
    return row


def _expire_stale_reservation(conn: Connection, reservation_id: UUID, listing_id: UUID) -> None:
    conn.execute(
        """
        UPDATE reservations
        SET status = 'expired'
        WHERE id = %(id)s AND status = 'active'
        """,
        {"id": reservation_id},
    )
    conn.execute(
        """
        UPDATE listings
        SET status = 'active', updated_at = now()
        WHERE id = %(id)s AND status = 'reserved'
        """,
        {"id": listing_id},
    )


def _get_active_reservation(conn: Connection, listing_id: UUID) -> dict[str, Any] | None:
    row = conn.execute(
        """
        SELECT id, listing_id, buyer_id, status, expires_at, created_at, idempotency_key
        FROM reservations
        WHERE listing_id = %(listing_id)s AND status = 'active'
        FOR UPDATE
        """,
        {"listing_id": listing_id},
    ).fetchone()
    if row is None:
        return None

    if row["expires_at"] <= _utcnow():
        _expire_stale_reservation(conn, row["id"], listing_id)
        return None

    return row


def create_reservation(
    conn: Connection,
    *,
    listing_id: UUID,
    buyer_id: UUID,
    idempotency_key: str,
) -> tuple[ReservationResponse, int]:
    """
    Create or replay a reservation inside an open transaction.
    Returns (response, http_status).
    """
    conn.execute(
        """
        INSERT INTO users (id, email, role)
        VALUES (%(id)s, %(email)s, 'buyer')
        ON CONFLICT (id) DO NOTHING
        """,
        {"id": buyer_id, "email": f"{buyer_id}@marketplace.regear.com"},
    )

    existing = _fetch_by_idempotency_key(conn, idempotency_key)
    if existing is not None:
        if existing["buyer_id"] != buyer_id or existing["listing_id"] != listing_id:
            raise ReservationError(
                409,
                ErrorBody(
                    code="IDEMPOTENCY_KEY_REUSE",
                    message="Idempotency key already used for a different reservation.",
                ),
            )
        return _row_to_response(existing, idempotent_replay=True), 200

    listing = conn.execute(
        """
        SELECT id, status
        FROM listings
        WHERE id = %(id)s
        FOR UPDATE
        """,
        {"id": listing_id},
    ).fetchone()

    if listing is None:
        raise ReservationError(
            404,
            ErrorBody(code="LISTING_NOT_FOUND", message="Listing does not exist."),
        )

    if listing["status"] not in ("active", "reserved"):
        raise ReservationError(
            422,
            ErrorBody(
                code="LISTING_NOT_RESERVABLE",
                message=f"Listing is not reservable (status={listing['status']}).",
            ),
        )

    active = _get_active_reservation(conn, listing_id)
    if active is not None:
        if active["buyer_id"] == buyer_id:
            return _row_to_response(active, idempotent_replay=False), 200
        raise ReservationError(
            409,
            ErrorBody(
                code="ALREADY_RESERVED",
                message="Listing is currently reserved by another buyer.",
            ),
        )

    if listing["status"] == "reserved" and active is None:
        pass

    expires_at = _utcnow() + RESERVATION_TTL

    # Use a savepoint so that a UniqueViolation from the partial unique index
    # or idempotency constraint doesn't abort the outer transaction -- psycopg3
    # aborts the transaction on error, making subsequent queries impossible
    # without a savepoint to roll back to.
    insert_failed: errors.UniqueViolation | None = None
    try:
        with conn.transaction():  # creates a SAVEPOINT inside an existing txn
            row = conn.execute(
                """
                INSERT INTO reservations (listing_id, buyer_id, idempotency_key, expires_at)
                VALUES (%(listing_id)s, %(buyer_id)s, %(key)s, %(expires_at)s)
                RETURNING id, listing_id, buyer_id, status, expires_at, created_at
                """,
                {
                    "listing_id": listing_id,
                    "buyer_id": buyer_id,
                    "key": idempotency_key,
                    "expires_at": expires_at,
                },
            ).fetchone()
    except errors.UniqueViolation as exc:
        insert_failed = exc

    if insert_failed is not None:
        constraint = getattr(insert_failed.diag, "constraint_name", None)
        if constraint == "idx_reservations_one_active_per_listing":
            active = conn.execute(
                """
                SELECT id, listing_id, buyer_id, status, expires_at, created_at
                FROM reservations
                WHERE listing_id = %(listing_id)s AND status = 'active'
                """,
                {"listing_id": listing_id},
            ).fetchone()
            if active and active["buyer_id"] != buyer_id:
                raise ReservationError(
                    409,
                    ErrorBody(
                        code="ALREADY_RESERVED",
                        message="Listing is currently reserved by another buyer.",
                    ),
                ) from insert_failed
            if active and active["buyer_id"] == buyer_id:
                return _row_to_response(active, idempotent_replay=False), 200
        if constraint == "idx_reservations_idempotency":
            replay = _fetch_by_idempotency_key(conn, idempotency_key)
            if replay is not None:
                return _row_to_response(replay, idempotent_replay=True), 200
        raise insert_failed

    conn.execute(
        """
        UPDATE listings
        SET status = 'reserved', updated_at = now()
        WHERE id = %(id)s
        """,
        {"id": listing_id},
    )

    assert row is not None
    return _row_to_response(row, idempotent_replay=False), 201
