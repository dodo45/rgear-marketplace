"""Pydantic schemas for API request/response bodies."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class ErrorBody(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorBody


class ReserveRequest(BaseModel):
    buyer_id: UUID
    idempotency_key: str = Field(min_length=1, max_length=128)


class ReservationResponse(BaseModel):
    reservation_id: UUID
    listing_id: UUID
    buyer_id: UUID
    status: Literal["active", "expired", "converted", "cancelled"]
    expires_at: datetime
    created_at: datetime
    idempotent_replay: bool = False


class ListingItem(BaseModel):
    id: UUID
    title: str
    price_cents: int
    category: str
    status: Literal["draft", "active", "reserved", "sold", "delisted"]
    store_name: str
    listed_at: datetime | None


class ListingDetail(BaseModel):
    id: UUID
    title: str
    description: str | None = None
    price_cents: int
    category: str
    status: Literal["draft", "active", "reserved", "sold", "delisted"]
    store_name: str
    listed_at: datetime | None


class ListingsPage(BaseModel):
    items: list[ListingItem]
    page: int
    page_size: int
    total: int
