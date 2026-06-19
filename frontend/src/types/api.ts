export type ListingStatus = "draft" | "active" | "reserved" | "sold" | "delisted";

export type ReservationStatus = "active" | "expired" | "converted" | "cancelled";

export interface Listing {
  id: string;
  title: string;
  price_cents: number;
  category: string;
  status: ListingStatus;
  store_name: string;
  listed_at: string | null;
  condition_grade?: string;
  image_url?: string;
}

export interface ListingsPage {
  items: Listing[];
  page: number;
  page_size: number;
  total: number;
}

export interface ListingsFilters {
  page: number;
  pageSize: number;
  category: string;
  minPrice: string;
  maxPrice: string;
  status: string;
}

export interface ReserveRequest {
  buyer_id: string;
  idempotency_key: string;
}

export interface Reservation {
  reservation_id: string;
  listing_id: string;
  buyer_id: string;
  status: ReservationStatus;
  expires_at: string;
  created_at: string;
  idempotent_replay: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export type ReserveErrorCode =
  | "ALREADY_RESERVED"
  | "LISTING_NOT_FOUND"
  | "LISTING_NOT_RESERVABLE"
  | "IDEMPOTENCY_KEY_REUSE"
  | "NETWORK"
  | "SERVER";

export class ReserveApiError extends Error {
  readonly code: ReserveErrorCode;
  readonly status: number;

  constructor(code: ReserveErrorCode, message: string, status: number) {
    super(message);
    this.name = "ReserveApiError";
    this.code = code;
    this.status = status;
  }
}

export interface LocalReservation {
  listingId: string;
  reservationId: string;
  expiresAt: string;
}
