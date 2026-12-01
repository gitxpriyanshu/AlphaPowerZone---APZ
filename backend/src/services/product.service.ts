import prisma from '../config/database.js';
import { Prisma } from '@prisma/client';
import { stripProductCost } from '../utils/sanitize.js';

interface ProductQuery {
  search?: string;
  category?: string;
  minPrice?: string;
  maxPrice?: string;
  minRating?: string;
  inStock?: string;
  isFeatured?: string;
  sort?: string;
  page?: string;
  limit?: string;
  admin?: string;
}

export const productService = {
  /**
   * Advanced product search and filtering
   */
  getProducts: async (query: ProductQuery, isOwner = false) => {
    const {
      search,
      category,
      minPrice,
      maxPrice,
      minRating,
      inStock,
      isFeatured,
      sort,
      page = '1',
      limit = '12',
      admin = 'false'
    } = query;

    // Cap page size so one request can't pull the whole catalog.
    const maxLimit = isOwner ? 500 : 100;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const take = Math.min(maxLimit, Math.max(1, parseInt(limit) || 12));
    const skip = (pageNum - 1) * take;

    // Build where clause (inactive products are visible to the owner only)
    const where: Prisma.ProductWhereInput = {
      isActive: isOwner && admin === 'true' ? undefined : true,
    };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { tags: { has: search } },
      ];
    }

    if (category && category.trim()) {
      const slugs = category.split(',').map(s => s.trim()).filter(Boolean);
      if (slugs.length === 1) {
        where.category = { slug: slugs[0] };
      } else if (slugs.length > 1) {
        where.category = { slug: { in: slugs } };
      }
    }

    if (minPrice || maxPrice) {
      where.price = {
        gte: minPrice ? parseFloat(minPrice) : undefined,
        lte: maxPrice ? parseFloat(maxPrice) : undefined,
      };
    }

    if (minRating) {
      where.avgRating = { gte: parseFloat(minRating) };
    }

    if (inStock === 'true') {
      where.stock = { gt: 0 };
    }

    if (isFeatured === 'true') {
      where.isFeatured = true;
    }

    // Build orderBy
    let orderBy: Prisma.ProductOrderByWithRelationInput = { createdAt: 'desc' };
    if (sort) {
      switch (sort) {
        case 'price_asc': orderBy = { price: 'asc' }; break;
        case 'price_desc': orderBy = { price: 'desc' }; break;
        case 'newest': orderBy = { createdAt: 'desc' }; break;
        case 'rating': orderBy = { avgRating: 'desc' }; break;
        case 'popular': orderBy = { reviewCount: 'desc' }; break;
      }
    }

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: { category: true },
        orderBy,
        skip,
        take,
      }),
      prisma.product.count({ where }),
    ]);

    const totalPages = Math.ceil(total / take);

    return {
      products: isOwner ? products : products.map((p) => stripProductCost(p)),
      total,
      page: pageNum,
      totalPages,
      hasNext: pageNum < totalPages,
    };
  },
};
