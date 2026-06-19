import { useCallback, useEffect, useState } from "react";

import { formatCountdown } from "../constants";

export function useReservationCountdown(expiresAt: string | null): string | null {
  const [label, setLabel] = useState<string | null>(null);

  const tick = useCallback(() => {
    if (!expiresAt) {
      setLabel(null);
      return;
    }
    const remaining = new Date(expiresAt).getTime() - Date.now();
    setLabel(formatCountdown(remaining));
  }, [expiresAt]);

  useEffect(() => {
    tick();
    if (!expiresAt) return undefined;

    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt, tick]);

  return label;
}

export function isReservationActive(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() > Date.now();
}
