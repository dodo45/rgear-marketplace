import { useEffect } from "react";

import { formatPrice } from "../constants";
import { useReservationCountdown, isReservationActive } from "../hooks/useReservationCountdown";
import type { Listing, LocalReservation } from "../types/api";

interface ListingCardProps {
  listing: Listing;
  localReservation: LocalReservation | undefined;
  isReserving: boolean;
  onReserve: (listingId: string) => void;
  onExpire: (listingId: string) => void;
}

export function ListingCard({
  listing,
  localReservation,
  isReserving,
  onReserve,
  onExpire,
}: ListingCardProps) {
  const isMine =
    localReservation?.listingId === listing.id &&
    isReservationActive(localReservation.expiresAt);

  const countdown = useReservationCountdown(isMine ? localReservation.expiresAt : null);

  useEffect(() => {
    if (
      localReservation?.listingId === listing.id &&
      !isReservationActive(localReservation.expiresAt)
    ) {
      onExpire(listing.id);
    }
  }, [listing.id, localReservation, onExpire]);

  const displayStatus = isMine ? "reserved (yours)" : listing.status;
  const canReserve = listing.status === "active" && !isMine;

  return (
    <div
      className="listing-card"
      role="article"
      tabIndex={0}
      aria-label={`${listing.title}, ${displayStatus}`}
      onKeyDown={(e) => {
        if (canReserve && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onReserve(listing.id);
        }
      }}
    >
      <div className="listing-card-body">
        <h3 className="listing-title">{listing.title}</h3>
        <div className="listing-price">{formatPrice(listing.price_cents)}</div>
        <div className="listing-meta">
          <span className="meta-chip">{listing.category}</span>
          <span className="meta-chip">{listing.store_name}</span>
        </div>
        <div>
          <span className={`status-badge status-${isMine ? 'reserved' : listing.status}`}>{displayStatus}</span>
        </div>
        {isMine && countdown && (
          <div className="countdown-badge" aria-live="polite">
            {countdown} remaining
          </div>
        )}
      </div>
      <button
        type="button"
        className="reserve-btn"
        disabled={!canReserve || isReserving}
        onClick={() => onReserve(listing.id)}
        aria-label={`Reserve ${listing.title}`}
      >
        {isReserving ? "Reserving..." : isMine ? "Reserved" : "Reserve"}
      </button>
    </div>
  );
}
