export const PAGE_SIZE = 12;

export const CATEGORIES = ["", "cameras", "lenses", "audio", "tools", "lighting", "accessories"] as const;

export const LISTING_STATUSES = ["", "active", "reserved", "sold", "delisted"] as const;

export const BUYER_STORAGE_KEY = "regear_buyer_id";

export function getOrCreateBuyerId(): string {
  const existing = sessionStorage.getItem(BUYER_STORAGE_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  sessionStorage.setItem(BUYER_STORAGE_KEY, id);
  return id;
}

export function formatPrice(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  }).format(paise / 100);
}

export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return "Expired";
  const totalSeconds = Math.floor(msRemaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
