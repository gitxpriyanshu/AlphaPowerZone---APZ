import React, { useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { MessageCircleQuestion, Search, Clock, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';
import { useUIStore } from '@store/uiStore';
import { useDebounce } from '@hooks/useDebounce';
import Button from '@components/ui/Button';

interface Question {
  id: string;
  question: string;
  answer: string | null;
  answeredAt: string | null;
  createdAt: string;
  askedBy?: string;
  status?: 'PENDING' | 'ANSWERED';
}

interface QuestionPage {
  questions: Question[];
  total: number;
  page: number;
  totalPages: number;
}

const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const QA: React.FC<{ q: Question; children?: React.ReactNode }> = ({ q, children }) => (
  <li className="py-5 border-b border-brand-border/70">
    <p className="flex gap-3 font-bold text-brand-text-primary">
      <span className="text-brand-accent font-black shrink-0">Q:</span>
      <span className="break-words min-w-0">{q.question}</span>
    </p>
    {q.answer ? (
      <p className="flex gap-3 mt-2 text-brand-text-secondary">
        <span className="text-brand-text-primary font-black shrink-0">A:</span>
        <span className="break-words min-w-0 whitespace-pre-line">{q.answer}</span>
      </p>
    ) : null}
    <p className="mt-2 ml-7 text-xs text-brand-text-muted">
      {q.askedBy ? `Asked by ${q.askedBy} · ` : ''}
      {q.answeredAt ? `Answered by AlphaPowerZone on ${date(q.answeredAt)}` : `Asked ${date(q.createdAt)}`}
    </p>
    {children}
  </li>
);

/** Questions and answers: answered ones for everybody, the shopper's own waiting ones, and the ask form. */
const ProductQuestions: React.FC<{ productId: string }> = ({ productId }) => {
  const qc = useQueryClient();
  const { isAuthenticated } = useAuthStore();
  const { openModal } = useUIStore();
  const [search, setSearch] = useState('');
  const q = useDebounce(search.trim(), 300);
  const [formOpen, setFormOpen] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const list = useInfiniteQuery<QuestionPage>({
    queryKey: ['product-questions', productId, q],
    queryFn: async ({ pageParam }) =>
      (await axiosInstance.get(`/questions/product/${productId}`, { params: { page: pageParam, limit: 5, q: q || undefined } })).data.data,
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  });
  const mine = useQuery<Question[]>({
    queryKey: ['my-questions', productId],
    queryFn: async () => (await axiosInstance.get(`/questions/product/${productId}/mine`, { silent: true } as any)).data.data,
    enabled: isAuthenticated,
  });

  const questions = list.data?.pages.flatMap((p) => p.questions) || [];
  const total = list.data?.pages[0]?.total ?? 0;
  const waiting = (mine.data || []).filter((m) => m.status === 'PENDING');

  const startAsking = () => {
    if (!isAuthenticated) {
      toast('Log in to ask a question');
      openModal('login');
      return;
    }
    setFormOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = text.trim();
    if (question.length < 10) return toast.error('Please write the full question (at least 10 characters)');
    setSaving(true);
    try {
      const { data } = await axiosInstance.post(`/questions/product/${productId}`, { question });
      toast.success(data.message || "Thanks! We'll answer soon.");
      setText('');
      setFormOpen(false);
      qc.invalidateQueries({ queryKey: ['my-questions', productId] });
    } catch {
      /* error toast from the interceptor */
    } finally {
      setSaving(false);
    }
  };

  const withdraw = async (id: string) => {
    try {
      await axiosInstance.delete(`/questions/${id}`);
      toast.success('Question removed');
      qc.invalidateQueries({ queryKey: ['my-questions', productId] });
    } catch {
      /* error toast from the interceptor */
    }
  };

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h3 className="text-xl font-black uppercase italic tracking-tighter">Questions &amp; answers</h3>
          <p className="text-xs text-brand-text-muted mt-1">
            {total ? `${total} answered question${total === 1 ? '' : 's'}` : 'Ask about size, fit, taste or anything else. We usually reply within a day.'}
          </p>
        </div>
        {!formOpen && (
          <Button onClick={startAsking} variant="outline" className="shrink-0">
            <MessageCircleQuestion size={16} className="mr-2" /> Ask a question
          </Button>
        )}
      </div>

      {formOpen && (
        <form onSubmit={submit} className="mb-8 p-5 rounded-brand-lg border border-brand-border bg-brand-surface space-y-3">
          <label htmlFor="ask-question" className="block text-[10px] font-black uppercase tracking-widest text-brand-text-muted">
            Your question
          </label>
          <textarea
            id="ask-question"
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 500))}
            rows={3}
            autoFocus
            placeholder="e.g. Does size 9 fit a wide foot?"
            className="w-full bg-brand-background border border-brand-border rounded-brand-md px-4 py-3 text-sm outline-none focus:border-brand-accent resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-brand-text-muted">{text.length}/500 · Shown on this page once we answer. Please don't share phone numbers or addresses.</span>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={saving}>
                Send
              </Button>
            </div>
          </div>
        </form>
      )}

      {waiting.length > 0 && (
        <div className="mb-8">
          <h4 className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1 flex items-center gap-1.5">
            <Clock size={12} /> Your questions waiting for an answer
          </h4>
          <ul>
            {waiting.map((m) => (
              <QA key={m.id} q={m}>
                <button
                  type="button"
                  onClick={() => withdraw(m.id)}
                  className="mt-2 ml-7 flex items-center gap-1 text-xs font-bold text-brand-text-muted hover:text-brand-error"
                >
                  <Trash2 size={12} /> Remove
                </button>
              </QA>
            ))}
          </ul>
        </div>
      )}

      {(total > 3 || q) && (
        <div className="relative mb-2">
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search questions"
            aria-label="Search questions"
            className="w-full bg-brand-surface border border-brand-border rounded-brand-md pl-11 pr-4 py-3 text-sm outline-none focus:border-brand-accent"
          />
        </div>
      )}

      {list.isLoading ? (
        <p className="py-10 text-center text-sm text-brand-text-muted">Loading questions…</p>
      ) : questions.length ? (
        <ul className={list.isFetching && !list.isFetchingNextPage ? 'opacity-60 transition-opacity' : ''}>
          {questions.map((item) => (
            <QA key={item.id} q={item} />
          ))}
        </ul>
      ) : q ? (
        <p className="py-10 text-center text-sm text-brand-text-muted">No answered questions mention "{q}". Ask it — we'll reply.</p>
      ) : (
        !waiting.length && <p className="py-10 text-center text-sm text-brand-text-muted">No questions yet. Be the first to ask.</p>
      )}

      {list.hasNextPage && (
        <div className="mt-6 text-center">
          <Button variant="outline" onClick={() => list.fetchNextPage()} isLoading={list.isFetchingNextPage}>
            More questions
          </Button>
        </div>
      )}
    </div>
  );
};

export default ProductQuestions;
