import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { FiSearch, FiEyeOff, FiTrash2, FiExternalLink, FiCheck } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useDebounce } from '@hooks/useDebounce';
import Pager from './Pager';

type Status = 'PENDING' | 'ANSWERED' | 'HIDDEN';
interface Q {
  id: string;
  question: string;
  answer: string | null;
  status: Status;
  createdAt: string;
  answeredAt: string | null;
  product: { id: string; name: string; slug: string; image: string | null };
  user: { name: string; email: string };
}
interface QPage {
  questions: Q[];
  total: number;
  page: number;
  totalPages: number;
  statusCounts: Record<Status, number>;
}

const TABS: { id: Status; label: string }[] = [
  { id: 'PENDING', label: 'Waiting' },
  { id: 'ANSWERED', label: 'Answered' },
  { id: 'HIDDEN', label: 'Hidden' },
];

const ago = (d: string) => {
  const h = Math.floor((Date.now() - new Date(d).getTime()) / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};

const QuestionCard: React.FC<{ q: Q; onDone: () => void }> = ({ q, onDone }) => {
  const [answer, setAnswer] = useState(q.answer || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setAnswer(q.answer || ''), [q.answer]);

  const update = async (body: { answer?: string; status?: Status }, msg: string) => {
    setBusy(true);
    try {
      await axiosInstance.patch(`/questions/admin/${q.id}`, body);
      toast.success(msg);
      onDone();
    } catch {
      /* error toast from the interceptor */
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('Delete this question for good?')) return;
    setBusy(true);
    try {
      await axiosInstance.delete(`/questions/admin/${q.id}`);
      toast.success('Question deleted');
      onDone();
    } catch {
      /* error toast from the interceptor */
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4 sm:p-6">
      <div className="flex items-start gap-3 mb-3">
        {q.product.image ? (
          <img src={q.product.image} alt="" className="w-12 h-12 rounded-brand-md object-cover shrink-0" loading="lazy" />
        ) : (
          <div className="w-12 h-12 rounded-brand-md bg-brand-surface-alt shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <a href={`/product/${q.product.slug}#questions`} target="_blank" rel="noreferrer" className="text-xs font-black uppercase tracking-wide hover:text-brand-accent inline-flex items-center gap-1">
            <span className="truncate">{q.product.name}</span> <FiExternalLink className="shrink-0 w-3 h-3" />
          </a>
          <p className="text-[11px] text-brand-text-muted mt-0.5 break-all">
            {q.user.name} · {q.user.email} · {ago(q.createdAt)}
          </p>
        </div>
      </div>
      <p className="font-bold mb-3 break-words whitespace-pre-line">{q.question}</p>
      <label className="sr-only" htmlFor={`ans-${q.id}`}>Answer</label>
      <textarea
        id={`ans-${q.id}`}
        rows={3}
        maxLength={2000}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder="Write the answer customers will see"
        className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-sm outline-none focus:border-brand-accent resize-y"
      />
      <div className="flex flex-wrap items-center justify-end gap-2 mt-3">
        <button onClick={remove} disabled={busy} className="mr-auto p-2 text-brand-text-muted hover:text-brand-error disabled:opacity-40" aria-label="Delete question">
          <FiTrash2 />
        </button>
        {q.status !== 'HIDDEN' && (
          <button
            onClick={() => update({ status: 'HIDDEN' }, 'Question hidden')}
            disabled={busy}
            className="flex items-center gap-1.5 px-4 py-2 rounded-brand-xl border border-brand-border text-[10px] font-black uppercase tracking-widest hover:border-brand-error hover:text-brand-error disabled:opacity-40"
          >
            <FiEyeOff /> Hide
          </button>
        )}
        <button
          onClick={() => update({ answer: answer.trim(), status: 'ANSWERED' }, q.status === 'ANSWERED' ? 'Answer updated' : 'Answered: the customer will be emailed')}
          disabled={busy || answer.trim().length < 2 || (q.status === 'ANSWERED' && answer.trim() === (q.answer || ''))}
          className="flex items-center gap-1.5 px-5 py-2 rounded-brand-xl bg-brand-accent text-brand-background text-[10px] font-black uppercase tracking-widest disabled:opacity-40"
        >
          <FiCheck /> {q.status === 'ANSWERED' ? 'Update answer' : q.status === 'HIDDEN' ? 'Answer and show' : 'Answer and publish'}
        </button>
      </div>
    </li>
  );
};

/** Staff: customer questions on products. Waiting questions come oldest first. */
const QuestionsPanel: React.FC = () => {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>('PENDING');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const q = useDebounce(search.trim(), 300);
  useEffect(() => setPage(1), [q, status]);

  const { data, isFetching } = useQuery<QPage>({
    queryKey: ['admin-questions', status, page, q],
    queryFn: async () => (await axiosInstance.get('/questions/admin', { params: { status, page, limit: 20, q: q || undefined } })).data.data,
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['admin-questions'] });
    qc.invalidateQueries({ queryKey: ['admin-question-count'] });
  };

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Product questions</h3>
          <p className="text-xs text-brand-text-muted mt-1">Questions appear on the product page once answered. The customer gets an email.</p>
        </div>
        <div className="relative w-full sm:w-72">
          <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-text-muted w-4 h-4" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Question, product or customer"
            aria-label="Search questions"
            className="w-full bg-brand-background/50 border border-brand-border rounded-brand-xl py-2.5 pl-11 pr-4 text-xs font-bold focus:border-brand-accent outline-none"
          />
        </div>
      </div>

      <div role="tablist" className="flex gap-2 mb-6 overflow-x-auto no-scrollbar">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={status === t.id}
            onClick={() => setStatus(t.id)}
            className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest whitespace-nowrap border transition-all ${
              status === t.id ? 'bg-brand-accent text-brand-background border-brand-accent' : 'border-brand-border text-brand-text-muted hover:text-brand-text-primary'
            }`}
          >
            {t.label} ({(data?.statusCounts?.[t.id] ?? 0).toLocaleString('en-IN')})
          </button>
        ))}
      </div>

      <ul className={`space-y-4 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
        {(data?.questions || []).map((item) => (
          <QuestionCard key={item.id} q={item} onDone={refresh} />
        ))}
      </ul>
      {data && !data.questions.length && (
        <p className="py-16 text-center text-sm text-brand-text-muted">
          {q ? `Nothing matches "${q}".` : status === 'PENDING' ? 'All caught up. No questions are waiting.' : 'Nothing here yet.'}
        </p>
      )}
      <Pager page={page} totalPages={data?.totalPages || 1} onPage={setPage} />
    </div>
  );
};

export default QuestionsPanel;
