import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { fetchListings } from "../api/client";
import type { ListingsFilters } from "../types/api";

export function listingsQueryKey(filters: ListingsFilters) {
  return ["listings", filters] as const;
}

export function useListings(filters: ListingsFilters) {
  const queryKey = useMemo(() => listingsQueryKey(filters), [filters]);

  return useQuery({
    queryKey,
    queryFn: () => fetchListings(filters),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  });
}
