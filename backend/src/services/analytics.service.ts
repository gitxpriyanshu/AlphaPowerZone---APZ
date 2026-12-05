import { Prisma, OrderStatus } from '@prisma/client';
import prisma from '../config/database.js';

/** Start of the current month in India time, as a UTC instant. */
const istMonthStart = (now = new Date()) => {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600_000);
};

/**
 * A real sale: COD orders, and online orders that were paid; not cancelled, returned to origin,
 * refunded or an exchange replacement.
 */
const SALE_SQL = Prisma.sql`o.status NOT IN ('CANCELLED','RTO','REFUNDED') AND o."paymentMethod" <> 'EXCHANGE' AND (o."paymentMethod" = 'COD' OR o."paymentStatus" = 'PAID')`;
const SALE_WHERE: Prisma.OrderWhereInput = {
  status: { notIn: ['CANCELLED', 'RTO', 'REFUNDED'] },
  paymentMethod: { not: 'EXCHANGE' },
  OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' }],
};

const ORDER_STATUSES = Object.values(OrderStatus) as string[];
const ORDER_SORTS: Record<string, Prisma.OrderOrderByWithRelationInput> = {
  newest: { createdAt: 'desc' },
  oldest: { createdAt: 'asc' },
  highest: { total: 'desc' },
  lowest: { total: 'asc' },
};

const pageArgs = (page?: unknown, limit?: unknown, max = 100, dflt = 25) => {
  const take = Math.min(max, Math.max(1, parseInt(String(limit ?? dflt)) || dflt));
  const pageNum = Math.max(1, parseInt(String(page ?? 1)) || 1);
  return { take, skip: (pageNum - 1) * take, page: pageNum };
};

export const analyticsService = {
  /**
   * Business overview. Everything is counted in the database (no loading of all orders), so it
   * stays fast with lakhs of orders.
   */
  getOverview: async () => {
    const startOfMonth = istMonthStart();

    const [
      collected,
      totalOrders,
      totalUsers,
      totalProducts,
      sales,
      salesThisMonth,
      ordersThisMonth,
      newUsersThisMonth,
      lowStockProducts,
      profitRows,
      statusCounts,
    ] = await Promise.all([
      prisma.order.aggregate({ _sum: { total: true }, where: { paymentStatus: 'PAID' } }),
      prisma.order.count({ where: SALE_WHERE }),
      prisma.user.count(),
      prisma.product.count({ where: { isActive: true } }),
      prisma.order.aggregate({ _sum: { total: true }, where: SALE_WHERE }),
      prisma.order.aggregate({ _sum: { total: true }, where: { ...SALE_WHERE, createdAt: { gte: startOfMonth } } }),
      prisma.order.count({ where: { ...SALE_WHERE, createdAt: { gte: startOfMonth } } }),
      prisma.user.count({ where: { createdAt: { gte: startOfMonth } } }),
      prisma.product.findMany({
        where: { isActive: true, stock: { lte: 5 } },
        select: { id: true, name: true, stock: true },
        orderBy: { stock: 'asc' },
        take: 50,
      }),
      // Profit on delivered orders, after the coupon discount given on each line.
      prisma.$queryRaw<{ profit: number | null }[]>`
        SELECT SUM((i.price - i."wholesalePrice") * i.qty - COALESCE(i.discount, 0))::float AS profit
        FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
        WHERE o.status = 'DELIVERED'`,
      prisma.order.groupBy({ by: ['status'], _count: { status: true } }),
    ]);

    const byStatus = Object.fromEntries(ORDER_STATUSES.map((st) => [st, 0])) as Record<string, number>;
    for (const c of statusCounts) byStatus[c.status] = c._count.status;

    return {
      /** Money actually received (online payments and COD collected on delivery). */
      totalRevenue: collected._sum.total || 0,
      /** Value of all real orders, including COD not yet delivered. */
      totalSales: sales._sum.total || 0,
      totalOrders,
      totalUsers,
      totalProducts,
      totalProfit: profitRows[0]?.profit || 0,
      revenueThisMonth: salesThisMonth._sum.total || 0,
      ordersThisMonth,
      newUsersThisMonth,
      lowStockProducts,
      /** Orders to pack and ship. */
      toShip: byStatus.CONFIRMED + byStatus.PROCESSING,
      delivered: byStatus.DELIVERED,
      byStatus,
    };
  },

  /**
   * Sales per day (India time) for the chart, grouped in the database.
   */
  getRevenueData: async (period: string) => {
    const days = period === '7d' ? 7 : period === '30d' ? 30 : period === '90d' ? 90 : 365;
    const since = new Date(Date.now() - days * 86400_000);
    const rows = await prisma.$queryRaw<{ date: string; revenue: number; orders: number }[]>`
      SELECT to_char(o."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date,
             SUM(o.total)::float AS revenue, COUNT(*)::int AS orders
      FROM "Order" o
      WHERE o."createdAt" >= ${since} AND ${SALE_SQL}
      GROUP BY 1 ORDER BY 1`;
    return rows;
  },

  /**
   * Get top performing products
   */
  getTopProducts: async (limit = 5) => {
    const topByRevenue = await prisma.orderItem.groupBy({
      by: ['productId'],
      _sum: { price: true, qty: true },
      orderBy: { _sum: { price: 'desc' } },
      take: limit,
    });

    const products = await prisma.product.findMany({
      where: { id: { in: topByRevenue.map(p => p.productId) } },
      select: { id: true, name: true, images: true },
    });

    return topByRevenue.map(item => ({
      ...products.find(p => p.id === item.productId),
      revenue: item._sum.price,
      unitsSold: item._sum.qty,
    }));
  },

  /**
   * Get order status distribution
   */
  getOrderStatusDistribution: async () => {
    const counts = await prisma.order.groupBy({
      by: ['status'],
      _count: { status: true },
    });

    return counts.map(item => ({
      status: item.status,
      count: item._count.status,
    }));
  },
  
  /** One page of customers, newest first, optionally matching a name, email or phone. */
  getCustomers: async (query: { page?: unknown; limit?: unknown; q?: unknown }) => {
    const { take, skip, page } = pageArgs(query.page, query.limit, 100, 24);
    const q = String(query.q || '').trim();
    const where: Prisma.UserWhereInput = q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q } },
            { mobile: { contains: q.replace(/\D/g, '') || q } },
          ],
        }
      : {};
    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true, name: true, email: true, phone: true, mobile: true, createdAt: true,
          _count: { select: { orders: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.user.count({ where }),
    ]);
    // Total spent on real orders, for just this page of customers.
    const spent = rows.length
      ? await prisma.order.groupBy({ by: ['userId'], where: { ...SALE_WHERE, userId: { in: rows.map((r) => r.id) } }, _sum: { total: true } })
      : [];
    const spentBy = new Map(spent.map((x) => [x.userId, x._sum.total || 0]));
    return {
      customers: rows.map((r) => ({ ...r, phone: r.phone || r.mobile, spent: spentBy.get(r.id) || 0 })),
      total,
      page,
      totalPages: Math.ceil(total / take),
    };
  },

  /**
   * One page of orders for the dashboard, filtered by status and a search (order number,
   * invoice, customer name/email/phone, AWB), with a count per status for the filter tabs.
   */
  getAllOrders: async (query: { page?: unknown; limit?: unknown; status?: unknown; q?: unknown; sort?: unknown }) => {
    const { take, skip, page } = pageArgs(query.page, query.limit, 100, 25);
    const status = String(query.status || 'ALL').toUpperCase();
    const q = String(query.q || '').trim().replace(/^#/, '');

    const search: Prisma.OrderWhereInput = q
      ? {
          OR: [
            { id: { endsWith: q.toLowerCase() } },
            { id: q },
            { invoiceNumber: { contains: q, mode: 'insensitive' } },
            { awbCode: { contains: q, mode: 'insensitive' } },
            { user: { name: { contains: q, mode: 'insensitive' } } },
            { user: { email: { contains: q, mode: 'insensitive' } } },
            { address: { name: { contains: q, mode: 'insensitive' } } },
            { address: { phone: { contains: q } } },
          ],
        }
      : {};
    const where: Prisma.OrderWhereInput = {
      ...search,
      ...(ORDER_STATUSES.includes(status) ? { status: status as OrderStatus } : {}),
    };

    const [orders, total, counts] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          user: {
            select: { id: true, name: true, email: true, phone: true, createdAt: true, _count: { select: { orders: true } } },
          },
          items: {
            include: { product: { select: { name: true, images: true, slug: true, weightGrams: true } } },
          },
          address: true,
          shipmentEvents: { orderBy: { eventAt: 'desc' }, take: 10 },
        },
        orderBy: ORDER_SORTS[String(query.sort)] || ORDER_SORTS.newest,
        skip,
        take,
      }),
      prisma.order.count({ where }),
      prisma.order.groupBy({ by: ['status'], where: search, _count: { status: true } }),
    ]);

    const statusCounts: Record<string, number> = { ALL: 0 };
    for (const c of counts) {
      statusCounts[c.status] = c._count.status;
      statusCounts.ALL += c._count.status;
    }
    return { orders, total, page, totalPages: Math.ceil(total / take), statusCounts };
  },
};
