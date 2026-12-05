import { Request, Response } from 'express';
import prisma from '../config/database.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';

import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { productService } from '../services/product.service.js';
import { productInputSchema, parseVariantsFromBody, saveVariants } from '../services/variant.service.js';
import { stripProductCost } from '../utils/sanitize.js';
import { seesCosts } from '../middlewares/ownerAuth.middleware.js';
import { uniqueSlug } from '../utils/slug.js';
import { expiryReport } from '../services/expiry.service.js';
import { importCatalog, exportCatalogCsv, templateCsv } from '../services/catalogImport.service.js';
import { sizeChartService } from '../services/sizeChart.service.js';
import { refreshSearchText } from '../services/searchIndex.service.js';
import { rescheduleFor } from '../services/reorder.service.js';

/** Update the search text after a catalog change; a failure is logged and never fails the save. */
const reindex = (where: Prisma.ProductWhereInput) =>
  refreshSearchText(where).catch((e) => console.error('[search] reindex failed:', e?.message));

const parseProductBody = (body: any) => {
  const parsed = productInputSchema.safeParse(body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid product details');
  return parsed.data;
};

const assertSizeChart = async (id: string | null | undefined) => {
  if (id && !(await prisma.sizeChart.findUnique({ where: { id }, select: { id: true } }))) {
    throw new ApiError(400, 'That size chart no longer exists');
  }
};

/** Customer-facing product: active variants only, no cost prices. */
const publicProduct = (product: any) =>
  stripProductCost({
    ...product,
    variants: (product.variants || []).filter((v: any) => v.isActive),
  });

const productInclude = {
  category: true,
  brand: true,
  variants: { orderBy: { position: 'asc' as const } },
};

export const getProducts = asyncHandler(async (req: Request, res: Response) => {
  const result = await productService.getProducts(req.query as any, !!req.owner, seesCosts(req));
  return res.status(200).json(
    new ApiResponse(200, result, 'Products fetched successfully')
  );
});

/** GET /products/suggest?q=: search-box suggestions (products, brands, categories). */
export const suggestProducts = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await productService.suggest(String(req.query.q || ''))));
});

/**
 * Get product by slug
 */
export const getProductBySlug = asyncHandler(async (req: Request, res: Response) => {
  const { slug } = req.params;

  // Reviews load separately, a page at a time (GET /reviews/product/:id).
  const found = await prisma.product.findUnique({
    where: { slug: slug as string },
    include: productInclude,
  });

  if (!found || (!found.isActive && !req.owner)) {
    throw new ApiError(404, 'Product not found');
  }
  const product = { ...found, sizeChart: await sizeChartService.forProduct(found) };

  return res.status(200).json(
    new ApiResponse(200, req.owner ? (seesCosts(req) ? product : stripProductCost(product)) : publicProduct(product), 'Product fetched successfully')
  );
});

export const getCategories = asyncHandler(async (req: Request, res: Response) => {
  const categories = await prisma.category.findMany({ orderBy: { name: 'asc' } });
  return res.status(200).json(
    new ApiResponse(200, categories, 'Categories fetched successfully')
  );
});

/**
 * POST /products (owner). Body: product fields + `variants: [{ size, color, flavor, weight, mrp, price|discount, wholesalePrice, stock, sku, images }]`.
 * Older clients may send a single mrp/discount/stock/sku instead of `variants`.
 */
export const createProduct = asyncHandler(async (req: Request, res: Response) => {
  const input = parseProductBody(req.body);
  const variants = parseVariantsFromBody(req.body);
  await assertSizeChart(input.sizeChartId);
  const slug = await uniqueSlug(input.name, async (s) => !!(await prisma.product.findUnique({ where: { slug: s } })));
  const first = variants[0];

  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        name: input.name,
        slug,
        description: input.description,
        categoryId: input.categoryId,
        brandId: input.brandId,
        audience: input.audience ?? null,
        specs: input.specs ?? undefined,
        hsnCode: input.hsnCode ?? null,
        gstRate: input.gstRate ?? null,
        weightGrams: input.weightGrams ?? null,
        ...(input.returnPolicy && { returnPolicy: input.returnPolicy }),
        sizeChartId: input.sizeChartId ?? null,
        fitNote: input.fitNote ?? null,
        reorderDays: input.reorderDays ?? null,
        images: input.images,
        tags: input.tags ?? [],
        isActive: input.isActive ?? true,
        isFeatured: input.isFeatured ?? false,
        // Summary fields; recomputed from variants by saveVariants.
        price: first.price,
        comparePrice: first.mrp,
        stock: 0,
      },
    });
    await saveVariants(tx, created.id, variants);
    return tx.product.findUnique({ where: { id: created.id }, include: productInclude });
  });

  await reindex({ id: product!.id });
  return res.status(201).json(new ApiResponse(201, product, 'Product created successfully'));
});

/** PUT /products/:id (owner). Same body as create; variants missing from the list are retired. */
export const updateProduct = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'Product not found');

  const input = parseProductBody(req.body);
  const variants = parseVariantsFromBody(req.body);
  await assertSizeChart(input.sizeChartId);
  const has = (field: string) => Object.prototype.hasOwnProperty.call(req.body ?? {}, field);

  const product = await prisma.$transaction(async (tx) => {
    await tx.product.update({
      where: { id },
      data: {
        // Only fields present in the request are changed, so a partial update can't wipe brand/category.
        name: input.name,
        ...(has('description') && { description: input.description }),
        ...(has('categoryId') && {
          category: input.categoryId ? { connect: { id: input.categoryId } } : { disconnect: true },
        }),
        ...(has('brandId') && {
          brand: input.brandId ? { connect: { id: input.brandId } } : { disconnect: true },
        }),
        ...(has('audience') && { audience: input.audience ?? null }),
        ...(has('specs') && { specs: input.specs ?? Prisma.DbNull }),
        ...(has('hsnCode') && { hsnCode: input.hsnCode ?? null }),
        ...(has('gstRate') && { gstRate: input.gstRate ?? null }),
        ...(has('weightGrams') && { weightGrams: input.weightGrams ?? null }),
        ...(input.returnPolicy && { returnPolicy: input.returnPolicy }),
        ...(has('sizeChartId') && {
          sizeChart: input.sizeChartId ? { connect: { id: input.sizeChartId } } : { disconnect: true },
        }),
        ...(has('fitNote') && { fitNote: input.fitNote ?? null }),
        ...(has('reorderDays') && { reorderDays: input.reorderDays ?? null }),
        ...(req.body.images !== undefined && { images: input.images }),
        ...(input.tags !== undefined && { tags: input.tags }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...(input.isFeatured !== undefined && { isFeatured: input.isFeatured }),
      },
    });
    await saveVariants(tx, id, variants);
    return tx.product.findUnique({ where: { id }, include: productInclude });
  });

  await reindex({ id });
  if (has('reorderDays') && (input.reorderDays ?? null) !== existing.reorderDays) await rescheduleFor({ id });
  return res.status(200).json(new ApiResponse(200, product, 'Product updated successfully'));
});

/** GET /products/facets?category=slug — options available for the shop filters. */
export const getFacets = asyncHandler(async (req: Request, res: Response) => {
  const facets = await productService.getFacets(req.query as any);
  return res.status(200).json(new ApiResponse(200, facets, 'Filters fetched successfully'));
});

/* ----------------------------- Brands ----------------------------- */

export const getBrands = asyncHandler(async (req: Request, res: Response) => {
  const brands = await prisma.brand.findMany({
    where: req.owner ? {} : { isActive: true },
    orderBy: { name: 'asc' },
    include: { _count: { select: { products: true } } },
  });
  return res.status(200).json(new ApiResponse(200, brands, 'Brands fetched successfully'));
});

const brandSchema = z.object({
  name: z.string().trim().min(1, 'Brand name is required').max(80),
  logo: z.string().max(2000).optional().nullable(),
  description: z.string().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const createBrand = asyncHandler(async (req: Request, res: Response) => {
  const parsed = brandSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid brand');
  const { name, logo, description, isActive } = parsed.data;
  if (await prisma.brand.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) {
    throw new ApiError(409, `Brand "${name}" already exists`);
  }
  const slug = await uniqueSlug(name, async (s) => !!(await prisma.brand.findUnique({ where: { slug: s } })));
  const brand = await prisma.brand.create({ data: { name, slug, logo, description, isActive: isActive ?? true } });
  return res.status(201).json(new ApiResponse(201, brand, 'Brand created successfully'));
});

export const updateBrand = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const parsed = brandSchema.partial().safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid brand');
  const existing = await prisma.brand.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'Brand not found');
  const { name, logo, description, isActive } = parsed.data;
  const brand = await prisma.brand.update({
    where: { id },
    data: {
      ...(name && name !== existing.name && { name }),
      ...(logo !== undefined && { logo }),
      ...(description !== undefined && { description }),
      ...(isActive !== undefined && { isActive }),
    },
  });
  if (brand.name !== existing.name) await reindex({ brandId: id });
  return res.status(200).json(new ApiResponse(200, brand, 'Brand updated successfully'));
});

/** Products of a deleted brand are kept and become "no brand". */
export const deleteBrand = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const existing = await prisma.brand.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'Brand not found');
  await prisma.brand.delete({ where: { id } });
  return res.status(200).json(new ApiResponse(200, {}, 'Brand deleted successfully'));
});

/* ---------------------------- Categories ---------------------------- */

/** A category's parent must exist, not be itself, and be a top-level category (two levels max). */
const checkParent = async (parentId: string | null | undefined, selfId?: string) => {
  if (!parentId) return null;
  if (parentId === selfId) throw new ApiError(400, 'A category cannot be its own parent');
  const parent = await prisma.category.findUnique({ where: { id: parentId } });
  if (!parent) throw new ApiError(404, 'Parent category not found');
  if (parent.parentId) throw new ApiError(400, 'Choose a top-level category as the parent (two levels max)');
  if (selfId && (await prisma.category.count({ where: { parentId: selfId } })) > 0) {
    throw new ApiError(400, 'This category has sub-categories, so it must stay top-level');
  }
  return parentId;
};

export const createCategory = asyncHandler(async (req: Request, res: Response) => {
  const { name, description, image } = req.body;
  if (!name || !String(name).trim()) throw new ApiError(400, 'Category name is required');
  const parentId = await checkParent(req.body.parentId);

  const slug = await uniqueSlug(name, async (s) => !!(await prisma.category.findUnique({ where: { slug: s } })));

  const category = await prisma.category.create({
    data: {
      name: String(name).trim(),
      slug,
      description,
      image,
      parentId,
    }
  });

  return res.status(201).json(
    new ApiResponse(201, category, 'Category created successfully')
  );
});

export const updateCategory = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const { name, description, image } = req.body;

  const existing = await prisma.category.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Category not found');
  }

  const slug = (existing.slug === 'uncategorized')
    ? 'uncategorized'
    : (name ? name.toLowerCase().replace(/ /g, '-').replace(/[^\w-]+/g, '') : existing.slug);

  const finalName = (existing.slug === 'uncategorized') ? 'Uncategorized' : name;
  const parentId = req.body.parentId === undefined ? undefined : await checkParent(req.body.parentId, id);
  // How long one unit lasts, for reorder reminders ('' / null = not a refill category).
  let reorderDays: number | null | undefined;
  if (req.body.reorderDays !== undefined) {
    reorderDays = req.body.reorderDays === null || req.body.reorderDays === '' ? null : Number(req.body.reorderDays);
    if (reorderDays !== null && (!Number.isInteger(reorderDays) || reorderDays < 1 || reorderDays > 365)) {
      throw new ApiError(400, 'Days must be a whole number from 1 to 365');
    }
  }

  const category = await prisma.category.update({
    where: { id },
    data: {
      ...(finalName && { name: finalName, slug }),
      ...(description !== undefined && { description }),
      ...(image !== undefined && { image }),
      ...(parentId !== undefined && { parentId }),
      ...(reorderDays !== undefined && { reorderDays }),
    }
  });
  if (category.name !== existing.name || category.parentId !== existing.parentId) {
    await reindex({ OR: [{ categoryId: id }, { category: { parentId: id } }] });
  }
  if (category.reorderDays !== existing.reorderDays || category.parentId !== existing.parentId) {
    await rescheduleFor({ OR: [{ categoryId: id }, { category: { parentId: id } }] });
  }

  return res.status(200).json(
    new ApiResponse(200, category, 'Category updated successfully')
  );
});

export const deleteCategory = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;

  const existing = await prisma.category.findUnique({
    where: { id }
  });

  if (!existing) {
    throw new ApiError(404, 'Category not found');
  }

  // Update products to set categoryId to null (no category)
  const affected = await prisma.product.findMany({
    where: { OR: [{ categoryId: existing.id }, { category: { parentId: existing.id } }] },
    select: { id: true },
  });
  await prisma.product.updateMany({
    where: { categoryId: existing.id },
    data: { categoryId: null }
  });

  await prisma.category.delete({ where: { id } });
  if (affected.length) await reindex({ id: { in: affected.map((p) => p.id) } });

  return res.status(200).json(
    new ApiResponse(200, {}, 'Category deleted successfully')
  );
});

export const reassignProducts = asyncHandler(async (req: Request, res: Response) => {
  const { reassignments } = req.body;

  if (!Array.isArray(reassignments)) {
    throw new ApiError(400, 'Invalid reassignments payload');
  }

  for (const { productId, categoryId } of reassignments) {
    const sanitizedCategoryId = categoryId && categoryId !== '' ? categoryId : null;
    await prisma.product.update({
      where: { id: productId },
      data: {
        category: sanitizedCategoryId
          ? { connect: { id: sanitizedCategoryId } }
          : { disconnect: true }
      }
    });
  }

  await reindex({ id: { in: reassignments.map((r: any) => String(r.productId)) } });
  return res.status(200).json(
    new ApiResponse(200, {}, 'Products reassigned successfully')
  );
});


/* ------------------------- expiry watch + bulk CSV ------------------------- */

/** GET /products/expiry-report (catalog): stock hidden for expiry and stock expiring soon. */
export const getExpiryReport = asyncHandler(async (_req: Request, res: Response) => {
  res.json(new ApiResponse(200, await expiryReport()));
});

/** GET /products/export.csv (catalog): the whole catalog, or ?template=1 for an example file. */
export const exportProductsCsv = asyncHandler(async (req: Request, res: Response) => {
  const template = req.query.template === '1';
  const csv = template ? templateCsv(seesCosts(req)) : await exportCatalogCsv(seesCosts(req));
  const day = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  res
    .set('Content-Type', 'text/csv; charset=utf-8')
    .set('Content-Disposition', `attachment; filename="${template ? 'apz-products-template' : `apz-products-${day}`}.csv"`)
    .set('Cache-Control', 'no-store')
    .send(csv);
});

/** POST /products/import?dryRun=true|false (catalog), body { csv }. A dry run saves nothing. */
export const importProductsCsv = asyncHandler(async (req: Request, res: Response) => {
  const csv = req.body?.csv;
  if (typeof csv !== 'string' || !csv.trim()) throw new ApiError(400, 'Choose a CSV file to upload');
  if (csv.length > 5_000_000) throw new ApiError(400, 'The file is too large (5 MB max). Split it into smaller files.');
  const dryRun = req.query.dryRun !== 'false';
  const startedAt = new Date();
  const result = await importCatalog(csv, { dryRun, canSeeCosts: seesCosts(req) });
  // Imported products were saved (updatedAt) during the import.
  if (!dryRun && result.applied) await reindex({ updatedAt: { gte: startedAt } });
  // The activity log records real imports as a summary (not the whole file); previews aren't changes.
  if (dryRun || !result.applied) res.locals.skipAudit = true;
  else res.locals.auditDetails = { summary: result.summary, rows: result.rows.length };
  res.json(new ApiResponse(200, result, result.errors.length ? 'Fix the problems and upload again' : dryRun ? 'Preview ready' : 'Catalog updated'));
});
