import { useEffect } from "react";

import { formatPrice } from "../constants";
import { useReservationCountdown, isReservationActive } from "../hooks/useReservationCountdown";
import type { Listing, LocalReservation } from "../types/api";

interface ListingRowProps {
  listing: Listing;
  localReservation: LocalReservation | undefined;
  isReserving: boolean;
  onReserve: (listingId: string) => void;
  onExpire: (listingId: string) => void;
}

export function ListingRow({
  listing,
  localReservation,
  isReserving,
  onReserve,
  onExpire,
}: ListingRowProps) {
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
    <tr
      tabIndex={0}
      aria-label={`${listing.title}, ${displayStatus}`}
      onKeyDown={(e) => {
        if (canReserve && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onReserve(listing.id);
        }
      }}
    >
      <td>{listing.title}</td>
      <td>{formatPrice(listing.price_cents)}</td>
      <td>{listing.category}</td>
      <td>{listing.store_name}</td>
      <td>
        <span className={`status ${isMine ? "status-reserved" : ""}`}>{displayStatus}</span>
        {isMine && countdown && (
          <div className="countdown" aria-live="polite">
            Expires in {countdown}
          </div>
        )}
      </td>
      <td>
        <button
          type="button"
          disabled={!canReserve || isReserving}
          onClick={() => onReserve(listing.id)}
          aria-label={`Reserve ${listing.title}`}
        >
          {isReserving ? "Reserving…" : isMine ? "Reserved" : "Reserve"}
        </button>
      </td>
    </tr>
  );
}
