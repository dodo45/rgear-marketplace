import type {
  ApiErrorBody,
  ListingsFilters,
  ListingsPage,
  ReserveRequest,
  Reservation,
} from "../types/api";
import { ReserveApiError } from "../types/api";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

function buildListingsUrl(filters: ListingsFilters): string {
  const params = new URLSearchParams({
    page: String(filters.page),
    page_size: String(filters.pageSize),
  });
  if (filters.category) params.set("category", filters.category);
  if (filters.minPrice) params.set("min_price", String(Number(filters.minPrice) * 100));
  if (filters.maxPrice) params.set("max_price", String(Number(filters.maxPrice) * 100));
  if (filters.status) params.set("status", filters.status);
  return `${API_BASE}/listings?${params.toString()}`;
}

export async function fetchListings(filters: ListingsFilters): Promise<ListingsPage> {
  const response = await fetch(buildListingsUrl(filters));
  if (!response.ok) {
    throw new Error(`Failed to load listings (${response.status})`);
  }
  return response.json() as Promise<ListingsPage>;
}

function mapErrorCode(code: string): ReserveApiError["code"] {
  if (
    code === "ALREADY_RESERVED" ||
    code === "LISTING_NOT_FOUND" ||
    code === "LISTING_NOT_RESERVABLE" ||
    code === "IDEMPOTENCY_KEY_REUSE"
  ) {
    return code;
  }
  return "SERVER";
}

export async function reserveListing(
  listingId: string,
  body: ReserveRequest,
): Promise<Reservation> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/listings/${listingId}/reserve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ReserveApiError("NETWORK", "Network error. Check your connection and retry.", 0);
  }

  if (response.ok) {
    return response.json() as Promise<Reservation>;
  }

  if (response.status >= 500) {
    throw new ReserveApiError("SERVER", "Server error. Please try again.", response.status);
  }

  const payload = (await response.json()) as ApiErrorBody;
  throw new ReserveApiError(
    mapErrorCode(payload.error.code),
    payload.error.message,
    response.status,
  );
}
