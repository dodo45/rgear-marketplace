import { useCallback, useMemo, useState } from "react";

import { PAGE_SIZE } from "../constants";
import { useListings } from "../hooks/useListings";
import { retryReserve, useReserveListing } from "../hooks/useReserveListing";
import type { ListingsFilters, LocalReservation } from "../types/api";
import { ReserveApiError } from "../types/api";
import { ErrorBanner } from "./ErrorBanner";
import { ListingFilters } from "./ListingFilters";
import { ListingCard } from "./ListingCard";
import { Pagination } from "./Pagination";

const defaultFilters: ListingsFilters = {
  page: 1,
  pageSize: PAGE_SIZE,
  category: "",
  minPrice: "",
  maxPrice: "",
  status: "",
};

export function ListingsPage() {
  const [filters, setFilters] = useState<ListingsFilters>(defaultFilters);
  const [localReservations, setLocalReservations] = useState<Record<string, LocalReservation>>(
    {},
  );
  const [banner, setBanner] = useState<string | null>(null);
  const [activeListingId, setActiveListingId] = useState<string | null>(null);
  const [lastFailed, setLastFailed] = useState<{ listingId: string } | null>(null);

  const { data, isLoading, isError, error } = useListings(filters);

  const handleReserved = useCallback((reservation: LocalReservation) => {
    setLocalReservations((prev) => ({
      ...prev,
      [reservation.listingId]: reservation,
    }));
    setBanner("Reservation confirmed — you have 30 minutes to complete checkout.");
    setLastFailed(null);
  }, []);

  const reserveMutation = useReserveListing(filters, handleReserved);

  const handleFilterChange = (patch: Partial<ListingsFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleReserve = (listingId: string) => {
    setActiveListingId(listingId);
    setBanner(null);
    reserveMutation.mutate(
      { listingId, filters },
      {
        onError: (err) => {
          if (err instanceof ReserveApiError) {
            switch (err.code) {
              case "ALREADY_RESERVED":
                setBanner("Someone else reserved this item. Choose another listing.");
                break;
              case "LISTING_NOT_RESERVABLE":
                setBanner("This listing is no longer available to reserve.");
                break;
              case "LISTING_NOT_FOUND":
                setBanner("Listing not found — it may have been removed.");
                break;
              case "NETWORK":
              case "SERVER":
                setBanner(`${err.message} Your reservation was not placed.`);
                setLastFailed({ listingId });
                break;
              default:
                setBanner(err.message);
            }
          } else {
            setBanner("Unexpected error. Please try again.");
            setLastFailed({ listingId });
          }
        },
        onSettled: () => setActiveListingId(null),
      },
    );
  };

  const handleExpire = useCallback((listingId: string) => {
    setLocalReservations((prev) => {
      const next = { ...prev };
      delete next[listingId];
      return next;
    });
  }, []);

  const total = data?.total ?? 0;

  const retryLabel = useMemo(() => {
    if (!lastFailed) return null;
    return "Retry reservation";
  }, [lastFailed]);

  return (
    <>
      <header className="page-header">
        <div className="header-content">
          <h1>ReGear</h1>
          <p className="header-subtitle">Professional gear marketplace</p>
        </div>
      </header>
      <main>
        <ListingFilters filters={filters} onChange={handleFilterChange} />

        {banner && <ErrorBanner message={banner} onDismiss={() => setBanner(null)} />}

        {retryLabel && lastFailed && (
          <div className="banner banner-info">
            <button
              type="button"
              onClick={() =>
                retryReserve(reserveMutation.mutate, {
                  listingId: lastFailed.listingId,
                  filters,
                })
              }
            >
              {retryLabel}
            </button>
          </div>
        )}

        {isLoading && (
          <div className="listings-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="listing-card skeleton" aria-hidden="true">
                <div className="listing-card-body">
                  <div className="skeleton-line" style={{ width: '70%', height: '1.25rem' }} />
                  <div className="skeleton-line" style={{ width: '40%', height: '1.5rem' }} />
                  <div className="skeleton-line" style={{ width: '90%', height: '1rem' }} />
                </div>
              </div>
            ))}
          </div>
        )}
        {isError && (
          <div className="banner banner-error" role="alert">
            {(error as Error).message}
          </div>
        )}

        {!isLoading && data && data.items.length === 0 && (
          <div className="empty-state">
            <div className="empty-icon">📦</div>
            <p>No listings match your filters.</p>
          </div>
        )}

        {data && data.items.length > 0 && (
          <>
            <p className="items-range">
              Showing {(filters.page - 1) * filters.pageSize + 1}–{Math.min(filters.page * filters.pageSize, total)} of {total} listings
            </p>
            <div className="listings-grid">
              {data.items.map((listing) => (
                <ListingCard
                  key={listing.id}
                  listing={listing}
                  localReservation={localReservations[listing.id]}
                  isReserving={activeListingId === listing.id && reserveMutation.isPending}
                  onReserve={handleReserve}
                  onExpire={handleExpire}
                />
              ))}
            </div>
          </>
        )}

        {data && (
          <Pagination
            page={filters.page}
            pageSize={filters.pageSize}
            total={total}
            onPageChange={(page) => handleFilterChange({ page })}
          />
        )}
      </main>
    </>
  );
}
