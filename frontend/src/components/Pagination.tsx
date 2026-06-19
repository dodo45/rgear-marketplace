interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, pageSize, total, onPageChange }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const pages: number[] = [];
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= page - 1 && i <= page + 1)) {
      pages.push(i);
    }
  }

  return (
    <nav className="pagination" aria-label="Listings pagination">
      <button type="button" className="page-btn" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
        Previous
      </button>
      {pages.map((p, idx) => {
        const showEllipsis = idx > 0 && p - (pages[idx - 1] ?? 0) > 1;
        return (
          <span key={p}>
            {showEllipsis && <span className="page-ellipsis">...</span>}
            <button type="button" className={`page-btn ${p === page ? 'active' : ''}`} onClick={() => onPageChange(p)} aria-current={p === page ? 'page' : undefined}>
              {p}
            </button>
          </span>
        );
      })}
      <button type="button" className="page-btn" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
        Next
      </button>
    </nav>
  );
}
