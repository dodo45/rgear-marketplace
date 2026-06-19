import { useMutation, useQueryClient } from "@tanstack/react-query";

import { reserveListing } from "../api/client";
import { getOrCreateBuyerId } from "../constants";
import { listingsQueryKey } from "./useListings";
import type { ListingsFilters, ListingsPage, LocalReservation } from "../types/api";
import { ReserveApiError } from "../types/api";

interface ReserveContext {
  previous?: ListingsPage;
  idempotencyKey: string;
}

interface ReserveVariables {
  listingId: string;
  filters: ListingsFilters;
}

const pendingKeys = new Map<string, string>();

function getIdempotencyKey(listingId: string): string {
  const existing = pendingKeys.get(listingId);
  if (existing) return existing;
  const key = crypto.randomUUID();
  pendingKeys.set(listingId, key);
  return key;
}

function clearIdempotencyKey(listingId: string): void {
  pendingKeys.delete(listingId);
}

export function useReserveListing(
  filters: ListingsFilters,
  onReserved: (reservation: LocalReservation) => void,
) {
  const queryClient = useQueryClient();
  const queryKey = listingsQueryKey(filters);

  return useMutation({
    mutationFn: async ({ listingId }: ReserveVariables) => {
      const idempotencyKey = getIdempotencyKey(listingId);
      return reserveListing(listingId, {
        buyer_id: getOrCreateBuyerId(),
        idempotency_key: idempotencyKey,
      });
    },
    onMutate: async ({ listingId }) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<ListingsPage>(queryKey);
      const idempotencyKey = getIdempotencyKey(listingId);

      if (previous) {
        queryClient.setQueryData<ListingsPage>(queryKey, {
          ...previous,
          items: previous.items.map((item) =>
            item.id === listingId ? { ...item, status: "reserved" } : item,
          ),
        });
      }

      return { previous, idempotencyKey } satisfies ReserveContext;
    },
    onSuccess: (reservation, { listingId }) => {
      clearIdempotencyKey(listingId);
      onReserved({
        listingId: reservation.listing_id,
        reservationId: reservation.reservation_id,
        expiresAt: reservation.expires_at,
      });
    },
    onError: (error, { listingId }, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }

      if (error instanceof ReserveApiError && error.code !== "NETWORK" && error.code !== "SERVER") {
        clearIdempotencyKey(listingId);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function retryReserve(
  mutate: ReturnType<typeof useReserveListing>["mutate"],
  variables: ReserveVariables,
): void {
  mutate(variables);
}
