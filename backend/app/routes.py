"""HTTP routes for listings and reservations."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse

from app.database import db_connection, db_transaction
from app.schemas import (
    ErrorResponse,
    ListingDetail,
    ListingItem,
    ListingsPage,
    ReserveRequest,
    ReservationResponse,
)
from app.services.reservation import ReservationError, create_reservation

router = APIRouter()


def _build_listing_filters(
    *,
    category: str | None,
    min_price: int | None,
    max_price: int | None,
    status: str | None,
) -> tuple[list[str], dict[str, object]]:
    """Build WHERE conditions and param dict from optional filter values."""
    conditions: list[str] = []
    params: dict[str, object] = {}

    if category:
        conditions.append("l.category = %(category)s")
        params["category"] = category
    if min_price is not None:
        conditions.append("l.price_cents >= %(min_price)s")
        params["min_price"] = min_price
    if max_price is not None:
        conditions.append("l.price_cents <= %(max_price)s")
        params["max_price"] = max_price
    if status:
        conditions.append("l.status = %(status)s::listing_status")
        params["status"] = status

    return conditions, params


@router.get("/listings", response_model=ListingsPage)
def list_listings(
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 24,
    category: str | None = None,
    min_price: int | None = None,
    max_price: int | None = None,
    status: str | None = None,
) -> ListingsPage:
    """Return a paginated, filterable list of marketplace listings.

    Supports optional filters on category, price range, and listing status.
    Results are ordered by recency (listed_at DESC, then created_at DESC).
    """
    offset = (page - 1) * page_size
    conditions, params = _build_listing_filters(
        category=category, min_price=min_price, max_price=max_price, status=status,
    )
    params["limit"] = page_size
    params["offset"] = offset

    where_clause = "WHERE " + " AND ".join(conditions) if conditions else ""

    with db_connection() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS count FROM listings l {where_clause}",
            params,
        ).fetchone()["count"]

        rows = conn.execute(
            f"""
            SELECT l.id, l.title, l.price_cents, l.category, l.status::text AS status,
                   l.listed_at, s.name AS store_name
            FROM listings l
            JOIN units u ON u.id = l.unit_id
            JOIN stores s ON s.id = u.store_id
            {where_clause}
            ORDER BY l.listed_at DESC NULLS LAST, l.created_at DESC
            LIMIT %(limit)s OFFSET %(offset)s
            """,
            params,
        ).fetchall()

    items = [ListingItem(**row) for row in rows]
    return ListingsPage(items=items, page=page, page_size=page_size, total=total)


@router.get("/listings/{listing_id}", response_model=ListingDetail)
def get_listing(listing_id: UUID) -> ListingDetail:
    """Fetch a single listing by ID for the detail page.

    Returns the full listing record including description. Raises 404
    if the listing does not exist.
    """
    with db_connection() as conn:
        row = conn.execute(
            """
            SELECT l.id, l.title, l.description, l.price_cents, l.category,
                   l.status::text AS status, l.listed_at, s.name AS store_name
            FROM listings l
            JOIN units u ON u.id = l.unit_id
            JOIN stores s ON s.id = u.store_id
            WHERE l.id = %(id)s
            """,
            {"id": listing_id},
        ).fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="Listing not found")

    return ListingDetail(**row)


@router.post(
    "/listings/{listing_id}/reserve",
    response_model=ReservationResponse,
    responses={
        200: {"description": "Idempotent replay or existing reservation for same buyer"},
        201: {"description": "New reservation created"},
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
def reserve_listing(listing_id: UUID, body: ReserveRequest) -> ReservationResponse | JSONResponse:
    try:
        with db_transaction() as conn:
            response, status_code = create_reservation(
                conn,
                listing_id=listing_id,
                buyer_id=body.buyer_id,
                idempotency_key=body.idempotency_key,
            )
    except ReservationError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.error.model_dump()},
        )

    return JSONResponse(status_code=status_code, content=response.model_dump(mode="json"))
