import React, { useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Star, BadgeCheck, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';
import { useUIStore } from '@store/uiStore';
import Button from '@components/ui/Button';
import { cn } from '@utils/cn';

interface Review {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  isVerified: boolean;
  createdAt: string;
  user: { name: string };
}

interface ReviewPage {
  reviews: Review[];
  total: number;
  page: number;
  totalPages: number;
  breakdown: Record<string, number>;
}

const Stars: React.FC<{ value: number; size?: number }> = ({ value, size = 16 }) => (
  <span className="flex gap-0.5 text-brand-accent" aria-label={`${value} out of 5 stars`}>
    {Array.from({ length: 5 }).map((_, i) => (
      <Star key={i} size={size} fill={i < Math.round(value) ? 'currentColor' : 'none'} className={i < Math.round(value) ? '' : 'text-brand-border'} />
    ))}
  </span>
);

const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Ratings summary, the list of reviews (newest first, 10 at a time) and the write/edit form.
 * Only customers who bought and received the product can review it (the server checks too).
 */
const ProductReviews: React.FC<{ productId: string; productSlug: string; avgRating: number; reviewCount: number }> = ({
  productId,
  productSlug,
  avgRating,
  reviewCount,
}) => {
  const qc = useQueryClient();
  const { isAuthenticated } = useAuthStore();
  const { openModal } = useUIStore();
  const [sort, setSort] = useState('recent');
  const [formOpen, setFormOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);

  const list = useInfiniteQuery<ReviewPage>({
    queryKey: ['reviews', productId, sort],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (await axiosInstance.get(`/reviews/product/${productId}`, { params: { page: pageParam, limit: 10, sort } })).data.data,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
  });

  const mine = useQuery<{ canReview: boolean; review: (Review & { title: string | null }) | null }>({
    queryKey: ['my-review', productId],
    queryFn: async () => (await axiosInstance.get(`/reviews/product/${productId}/mine`, { silent: true } as any)).data.data,
    enabled: isAuthenticated,
  });

  const first = list.data?.pages[0];
  const total = first?.total ?? reviewCount;
  const breakdown = first?.breakdown || {};
  const reviews = list.data?.pages.flatMap((p) => p.reviews) || [];
  const myReview = mine.data?.review || null;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['reviews', productId] });
    qc.invalidateQueries({ queryKey: ['my-review', productId] });
    qc.invalidateQueries({ queryKey: ['product', productSlug] });
  };

  const startWriting = () => {
    if (!isAuthenticated) {
      toast('Log in to write a review');
      openModal('login');
      return;
    }
    if (myReview) {
      setRating(myReview.rating);
      setTitle(myReview.title || '');
      setBody(myReview.body || '');
      setFormOpen(true);
      return;
    }
    if (mine.data && !mine.data.canReview) {
      toast('You can review this product once your order of it is delivered.');
      return;
    }
    setRating(0);
    setTitle('');
    setBody('');
    setFormOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) return toast.error('Tap a star to rate the product');
    if (body.trim() && body.trim().length < 10) return toast.error('Please write at least 10 characters, or leave it empty');
    setSaving(true);
    try {
      const payload = { rating, title: title.trim() || undefined, body: body.trim() || undefined };
      if (myReview) await axiosInstance.put(`/reviews/${myReview.id}`, payload);
      else await axiosInstance.post(`/reviews/${productId}`, payload);
      toast.success(myReview ? 'Review updated' : 'Thanks! Your review is live.');
      setFormOpen(false);
      refresh();
    } catch {
      /* the API error is shown by the axios interceptor */
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!myReview || !window.confirm('Delete your review?')) return;
    try {
      await axiosInstance.delete(`/reviews/${myReview.id}`);
      toast.success('Review deleted');
      setFormOpen(false);
      refresh();
    } catch {
      /* shown by the interceptor */
    }
  };

  return (
    <div className="space-y-10">
      {/* Summary */}
      <div className="grid grid-cols-1 md:grid-cols-[auto_1fr_auto] items-center gap-8 bg-brand-surface-alt p-6 sm:p-8 rounded-brand-xl">
        <div className="text-center md:text-left">
          <p className="text-5xl font-black font-display italic tracking-tighter mb-2">{total ? avgRating.toFixed(1) : '–'}</p>
          <Stars value={avgRating} size={20} />
          <p className="mt-2 text-xs text-brand-text-muted font-bold">
            {total ? `${total.toLocaleString('en-IN')} review${total === 1 ? '' : 's'}` : 'No reviews yet'}
          </p>
        </div>
        <div className="space-y-1.5 w-full max-w-sm mx-auto">
          {[5, 4, 3, 2, 1].map((n) => {
            const count = breakdown[n] || 0;
            const pct = total ? Math.round((count / total) * 100) : 0;
            return (
              <div key={n} className="flex items-center gap-3 text-xs">
                <span className="w-8 font-bold flex items-center gap-0.5">{n}<Star size={11} className="text-brand-accent" fill="currentColor" /></span>
                <div className="flex-1 h-2 bg-white rounded-full overflow-hidden">
                  <div className="h-full bg-brand-accent rounded-full" style={{ width: `${pct}%` }} />
                </div>
                <span className="w-9 text-right text-brand-text-muted">{pct}%</span>
              </div>
            );
          })}
        </div>
        <div className="text-center space-y-2">
          <Button size="lg" onClick={startWriting}>
            {myReview ? 'Edit Your Review' : 'Write a Review'}
          </Button>
          <p className="text-[11px] text-brand-text-muted">Only verified buyers can review</p>
        </div>
      </div>

      {/* Write / edit */}
      {formOpen && (
        <form onSubmit={submit} className="border border-brand-border rounded-brand-xl p-6 sm:p-8 space-y-5">
          <div>
            <p className="text-sm font-bold mb-2">Your rating</p>
            <div className="flex gap-1" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} star${n > 1 ? 's' : ''}`}
                  onClick={() => setRating(n)}
                  onMouseEnter={() => setHover(n)}
                  onMouseLeave={() => setHover(0)}
                  className="p-1"
                >
                  <Star size={30} className="text-brand-accent" fill={(hover || rating) >= n ? 'currentColor' : 'none'} />
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="text-sm font-bold">Headline (optional)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
              placeholder="e.g. Mixes well, great taste"
              className="mt-1 w-full border border-brand-border rounded-brand-md px-4 py-3 outline-none focus:border-brand-accent"
            />
          </label>
          <label className="block">
            <span className="text-sm font-bold">Your review (optional)</span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={1000}
              rows={4}
              placeholder="What did you like or dislike? How did it fit, taste or perform?"
              className="mt-1 w-full border border-brand-border rounded-brand-md px-4 py-3 outline-none focus:border-brand-accent resize-y"
            />
            <span className="text-[11px] text-brand-text-muted">{body.length}/1000</span>
          </label>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" isLoading={saving}>{myReview ? 'Save Changes' : 'Post Review'}</Button>
            <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>Cancel</Button>
            {myReview && (
              <Button type="button" variant="ghost" onClick={remove} className="text-red-500 ml-auto gap-2">
                <Trash2 size={16} /> Delete
              </Button>
            )}
          </div>
        </form>
      )}

      {/* List */}
      {total > 0 && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <p className="font-bold">Customer reviews</p>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort reviews"
              className="border border-brand-border rounded-brand-md px-3 py-2 text-sm font-bold bg-white"
            >
              <option value="recent">Most recent</option>
              <option value="highest">Highest rated</option>
              <option value="lowest">Lowest rated</option>
            </select>
          </div>
          <ul className="divide-y divide-brand-border">
            {reviews.map((r) => (
              <li key={r.id} className="py-6">
                <div className="flex items-center gap-3 mb-2">
                  <Stars value={r.rating} />
                  {r.title && <p className="font-bold">{r.title}</p>}
                </div>
                {r.body && <p className="text-brand-text-secondary leading-relaxed whitespace-pre-line">{r.body}</p>}
                <p className="mt-3 text-xs text-brand-text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-bold text-brand-text-primary">{r.user.name}</span>
                  {r.isVerified && (
                    <span className="flex items-center gap-1 text-emerald-600 font-bold">
                      <BadgeCheck size={13} /> Verified buyer
                    </span>
                  )}
                  <span>· {date(r.createdAt)}</span>
                  {myReview?.id === r.id && (
                    <button onClick={startWriting} className="flex items-center gap-1 text-brand-accent font-bold ml-2">
                      <Pencil size={12} /> Edit
                    </button>
                  )}
                </p>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div className="text-center mt-4">
              <Button variant="outline" onClick={() => list.fetchNextPage()} isLoading={list.isFetchingNextPage}>
                Show more reviews
              </Button>
            </div>
          )}
        </div>
      )}
      {!total && !list.isLoading && (
        <p className={cn('text-center text-brand-text-muted py-8')}>No reviews yet. Bought this? Be the first to review it.</p>
      )}
    </div>
  );
};

export default ProductReviews;
