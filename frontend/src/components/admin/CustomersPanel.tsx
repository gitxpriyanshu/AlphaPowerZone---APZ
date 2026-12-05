import React, { useEffect, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { FiMail, FiPhone, FiShoppingBag, FiArrowRight, FiSearch } from 'react-icons/fi';
import axiosInstance from '@config/axiosInstance';
import { useDebounce } from '@hooks/useDebounce';
import Pager from './Pager';

interface CustomerPage {
  customers: any[];
  total: number;
  page: number;
  totalPages: number;
}

/** Customers, 24 per page, searchable by name, email or phone (searched on the server). */
const CustomersPanel: React.FC<{ search: string; onOpen: (customer: any) => void }> = ({ search, onOpen }) => {
  const [page, setPage] = useState(1);
  const [own, setOwn] = useState('');
  const q = useDebounce((own || search).trim(), 300);
  useEffect(() => setPage(1), [q]);

  const { data, isFetching } = useQuery<CustomerPage>({
    queryKey: ['admin-customers', page, q],
    queryFn: async () => (await axiosInstance.get('/analytics/customers', { params: { page, limit: 24, q: q || undefined } })).data.data,
    placeholderData: keepPreviousData,
  });
  const customers = data?.customers || [];

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6 sm:mb-8">
        <div>
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Customers</h3>
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
            {data ? `${data.total.toLocaleString('en-IN')} ${q ? 'found' : 'total'}` : 'Loading…'}
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-text-muted w-4 h-4" />
          <input
            type="search"
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            placeholder="Name, email or phone"
            aria-label="Search customers"
            className="w-full bg-brand-background/50 border border-brand-border rounded-brand-xl py-2.5 pl-11 pr-4 text-xs font-bold focus:border-brand-accent outline-none"
          />
        </div>
      </div>

      <div className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
        {customers.map((c) => (
          <div key={c.id} className="min-w-0 bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4 sm:p-6 hover:border-brand-accent/30 transition-all">
            <div className="flex items-center gap-4 mb-5">
              <div className="w-12 h-12 flex-shrink-0 bg-brand-accent/10 border border-brand-accent/20 rounded-full flex items-center justify-center text-brand-accent font-black text-lg">
                {c.name?.charAt(0)?.toUpperCase()}
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-black text-brand-text-primary truncate">{c.name}</h4>
                <p className="text-[10px] font-bold text-brand-text-muted">
                  Joined {new Date(c.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
              </div>
            </div>
            <div className="space-y-2.5 text-brand-text-muted">
              <div className="flex items-center gap-3"><FiMail className="w-3.5 h-3.5 flex-shrink-0" /><span className="text-xs font-bold break-all">{c.email}</span></div>
              <div className="flex items-center gap-3"><FiPhone className="w-3.5 h-3.5" /><span className="text-xs font-bold">{c.phone || '–'}</span></div>
            </div>
            <div className="mt-5 pt-5 border-t border-brand-border flex justify-between items-center gap-3">
              <div className="flex items-center gap-2 text-xs font-black">
                <FiShoppingBag className="w-3.5 h-3.5 text-brand-accent" /> {c._count?.orders || 0} {c._count?.orders === 1 ? 'order' : 'orders'} · ₹{Math.round(c.spent || 0).toLocaleString('en-IN')}
              </div>
              <button onClick={() => onOpen(c)} className="py-2 text-[10px] font-black uppercase tracking-widest text-brand-accent flex items-center gap-1 hover:gap-2 transition-all">
                Profile <FiArrowRight />
              </button>
            </div>
          </div>
        ))}
      </div>
      {data && !customers.length && (
        <p className="py-16 text-center text-sm text-brand-text-muted">{q ? `No customers match "${q}".` : 'No customers yet.'}</p>
      )}
      <Pager page={page} totalPages={data?.totalPages || 1} onPage={setPage} />
    </div>
  );
};

export default CustomersPanel;
