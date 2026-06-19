import { CATEGORIES, LISTING_STATUSES } from "../constants";
import type { ListingsFilters } from "../types/api";

interface ListingFiltersProps {
  filters: ListingsFilters;
  onChange: (patch: Partial<ListingsFilters>) => void;
}

export function ListingFilters({ filters, onChange }: ListingFiltersProps) {
  return (
    <section className="filters" aria-label="Listing filters">
      <label>
        Category
        <select
          value={filters.category}
          onChange={(e) => onChange({ category: e.target.value, page: 1 })}
        >
          <option value="">All</option>
          {CATEGORIES.filter(Boolean).map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </label>

      <label>
        Min price (₹)
        <input
          type="number"
          min={0}
          placeholder="₹0"
          value={filters.minPrice}
          onChange={(e) => onChange({ minPrice: e.target.value, page: 1 })}
        />
      </label>

      <label>
        Max price (₹)
        <input
          type="number"
          min={0}
          placeholder="₹0"
          value={filters.maxPrice}
          onChange={(e) => onChange({ maxPrice: e.target.value, page: 1 })}
        />
      </label>

      <label>
        Status
        <select
          value={filters.status}
          onChange={(e) => onChange({ status: e.target.value, page: 1 })}
        >
          <option value="">All</option>
          {LISTING_STATUSES.filter(Boolean).map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
      </label>

      <div style={{ display: 'flex', alignItems: 'flex-end' }}>
        <button type="button" className="clear-filters-btn" onClick={() => onChange({ category: '', minPrice: '', maxPrice: '', status: '', page: 1 })}>
          Clear filters
        </button>
      </div>
    </section>
  );
}
