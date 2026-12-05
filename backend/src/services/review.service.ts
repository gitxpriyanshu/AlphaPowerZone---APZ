import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';

export const reviewService = {
  /**
   * Recalculate product rating stats
   */
  updateProductRating: async (productId: string) => {
    const stats = await prisma.review.aggregate({
      where: { productId },
      _avg: { rating: true },
      _count: { rating: true },
    });

    await prisma.product.update({
      where: { id: productId },
      data: {
        avgRating: stats._avg.rating || 0,
        reviewCount: stats._count.rating || 0,
      },
    });
  },

  /**
   * One page of a product's reviews, plus how many of each star rating (for the rating bars).
   */
  getProductReviews: async (productId: string, page = 1, limit = 10, sort = 'recent') => {
    const take = Math.min(50, Math.max(1, limit || 10));
    const pageNum = Math.max(1, page || 1);
    const orderBy =
      sort === 'highest' ? [{ rating: 'desc' as const }, { createdAt: 'desc' as const }]
      : sort === 'lowest' ? [{ rating: 'asc' as const }, { createdAt: 'desc' as const }]
      : [{ createdAt: 'desc' as const }];

    const [reviews, total, counts] = await Promise.all([
      prisma.review.findMany({
        where: { productId },
        select: {
          id: true, rating: true, title: true, body: true, images: true, isVerified: true, createdAt: true,
          user: { select: { name: true, avatar: true } },
        },
        orderBy,
        skip: (pageNum - 1) * take,
        take,
      }),
      prisma.review.count({ where: { productId } }),
      prisma.review.groupBy({ by: ['rating'], where: { productId }, _count: { rating: true } }),
    ]);

    const breakdown: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    for (const c of counts) breakdown[c.rating] = c._count.rating;

    return {
      // Only the first name is shown publicly.
      reviews: reviews.map(({ user, ...r }) => ({ ...r, user: { name: (user?.name || 'Customer').split(' ')[0], avatar: user?.avatar ?? null } })),
      total,
      page: pageNum,
      totalPages: Math.ceil(total / take),
      breakdown,
    };
  },

  /**
   * Recent good reviews with some text, for the home page ("what customers say").
   * Only verified buyers, only active products, first name only.
   */
  getFeaturedReviews: async (limit = 6) => {
    const rows = await prisma.review.findMany({
      where: { rating: { gte: 4 }, isVerified: true, body: { not: null }, product: { isActive: true } },
      select: {
        id: true, rating: true, title: true, body: true, createdAt: true,
        user: { select: { name: true } },
        product: { select: { name: true, slug: true } },
      },
      orderBy: [{ rating: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(12, Math.max(1, limit)),
    });
    return rows.map(({ user, ...r }) => ({ ...r, user: { name: (user?.name || 'Customer').split(' ')[0] } }));
  },

  /** Can this customer review the product (bought and received it), and their review if any. */
  getMyReview: async (userId: string, productId: string) => {
    const [review, delivered] = await Promise.all([
      prisma.review.findUnique({ where: { userId_productId: { userId, productId } } }),
      prisma.order.findFirst({ where: { userId, status: 'DELIVERED', items: { some: { productId } } }, select: { id: true } }),
    ]);
    return { canReview: !!delivered && !review, review };
  },

  /**
   * Create review (only for a product the customer bought and received, so every review is verified).
   */
  createReview: async (userId: string, productId: string, data: { rating: number; title?: string; body?: string; images?: string[] }) => {
    const order = await prisma.order.findFirst({
      where: { userId, status: 'DELIVERED', items: { some: { productId } } },
      select: { id: true },
    });
    if (!order) {
      throw new ApiError(403, 'You can only review products you have purchased and received');
    }

    const existing = await prisma.review.findUnique({ where: { userId_productId: { userId, productId } } });
    if (existing) throw new ApiError(400, 'You have already reviewed this product');

    const review = await prisma.review.create({
      data: {
        userId,
        productId,
        rating: data.rating,
        title: data.title?.trim() || null,
        body: data.body?.trim() || null,
        images: data.images ?? [],
        isVerified: true,
      },
    });

    await reviewService.updateProductRating(productId);
    return review;
  },

  /**
   * Update review
   */
  updateReview: async (userId: string, reviewId: string, data: { rating?: number; title?: string; body?: string; images?: string[] }) => {
    const review = await prisma.review.findUnique({ where: { id: reviewId } });
    if (!review) throw new ApiError(404, 'Review not found');
    if (review.userId !== userId) throw new ApiError(403, 'You can only update your own review');

    const updated = await prisma.review.update({
      where: { id: reviewId },
      data: {
        rating: data.rating,
        title: data.title === undefined ? undefined : data.title.trim() || null,
        body: data.body === undefined ? undefined : data.body.trim() || null,
        images: data.images,
      },
    });

    await reviewService.updateProductRating(review.productId);
    return updated;
  },

  /**
   * Delete review
   */
  deleteReview: async (userId: string, reviewId: string, isOwner = false) => {
    const review = await prisma.review.findUnique({ where: { id: reviewId } });
    if (!review) throw new ApiError(404, 'Review not found');
    
    if (!isOwner && review.userId !== userId) {
      throw new ApiError(403, 'Unauthorized');
    }

    await prisma.review.delete({ where: { id: reviewId } });
    await reviewService.updateProductRating(review.productId);
  },
};
