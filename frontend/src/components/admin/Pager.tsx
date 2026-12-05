import React from 'react';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';

/** Previous / page x of y / next, for admin lists loaded a page at a time. */
const Pager: React.FC<{ page: number; totalPages: number; onPage: (p: number) => void }> = ({ page, totalPages, onPage }) => {
  if (totalPages <= 1) return null;
  const btn =
    'flex items-center gap-1 px-4 py-2 rounded-brand-xl border border-brand-border text-[10px] font-black uppercase tracking-widest disabled:opacity-30 hover:border-brand-accent hover:text-brand-accent transition-all';
  return (
    <nav className="mt-8 flex items-center justify-center gap-4" aria-label="Pages">
      <button className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <FiChevronLeft /> Prev
      </button>
      <span className="text-xs font-black text-brand-text-muted">
        Page {page} of {totalPages.toLocaleString('en-IN')}
      </span>
      <button className={btn} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
        Next <FiChevronRight />
      </button>
    </nav>
  );
};

export default Pager;
