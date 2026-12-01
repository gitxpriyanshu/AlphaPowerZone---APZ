import { Request, Response } from 'express';
import prisma from '../config/database.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';

import { productService } from '../services/product.service.js';
import { stripProductCost } from '../utils/sanitize.js';

/**
 * Get all products with advanced filtering and search
 */
const toSlug = (name: string) =>
  String(name).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]+/g, '').replace(/-+/g, '-');

/** Validate admin price/stock input so a typo can't create a NaN or negative price. */
const parsePricing = (body: any) => {
  const mrp = Number(body.mrp);
  const discount = Number(body.discount ?? 0);
  const stock = Number(body.stock ?? 0);
  const wholesalePrice = Number(body.wholesalePrice ?? 0);
  if (!Number.isFinite(mrp) || mrp <= 0) throw new ApiError(400, 'MRP must be a positive number');
  if (!Number.isInteger(discount) || discount < 0 || discount > 95) throw new ApiError(400, 'Discount must be a whole number between 0 and 95');
  if (!Number.isInteger(stock) || stock < 0) throw new ApiError(400, 'Stock must be a whole number, 0 or more');
  if (!Number.isFinite(wholesalePrice) || wholesalePrice < 0) throw new ApiError(400, 'Wholesale price must be 0 or more');
  const sellingPrice = Math.round(mrp * (1 - discount / 100) * 100) / 100;
  return { mrp, discount, stock, wholesalePrice, sellingPrice };
};

export const getProducts = asyncHandler(async (req: Request, res: Response) => {
  const result = await productService.getProducts(req.query as any, !!req.owner);
  return res.status(200).json(
    new ApiResponse(200, result, 'Products fetched successfully')
  );
});

/**
 * Get product by slug
 */
export const getProductBySlug = asyncHandler(async (req: Request, res: Response) => {
  const { slug } = req.params;

  const product = await prisma.product.findUnique({
    where: { slug: slug as string },
    include: {
      category: true,
      reviews: {
        include: {
          user: {
            select: { name: true, avatar: true }
          }
        }
      }
    }
  });

  if (!product || (!product.isActive && !req.owner)) {
    throw new ApiError(404, 'Product not found');
  }

  return res.status(200).json(
    new ApiResponse(200, req.owner ? product : stripProductCost(product), 'Product fetched successfully')
  );
});

export const getCategories = asyncHandler(async (req: Request, res: Response) => {
  const categories = await prisma.category.findMany();
  return res.status(200).json(
    new ApiResponse(200, categories, 'Categories fetched successfully')
  );
});

export const createProduct = asyncHandler(async (req: Request, res: Response) => {
  const { name, description, mrp, discount, stock, categoryId, images, sku } = req.body;
  const pricing = parsePricing(req.body);

  if (!name || !String(name).trim()) throw new ApiError(400, 'Product name is required');

  // Unique slug: same product name from two brands/sizes must not collide.
  let slug = toSlug(name);
  if (await prisma.product.findUnique({ where: { slug } })) {
    slug = `${slug}-${Date.now().toString(36)}`;
  }
  const sellingPrice = pricing.sellingPrice;

  const product = await prisma.product.create({
    data: {
      name,
      slug,
      description,
      price: sellingPrice,
      comparePrice: pricing.mrp,
      discount: pricing.discount,
      stock: pricing.stock,
      categoryId: categoryId || null,
      images,
      sku: sku || null,
      wholesalePrice: pricing.wholesalePrice,
    }
  });

  return res.status(201).json(
    new ApiResponse(201, product, 'Product created successfully')
  );
});

export const updateProduct = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { name, description, mrp, discount, stock, categoryId, images, sku, wholesalePrice } = req.body;
  
  const pricing = parsePricing(req.body);
  const sellingPrice = pricing.sellingPrice;
  const sanitizedCategoryId = categoryId && categoryId !== '' ? categoryId : null;

  const product = await prisma.product.update({
    where: { id: id as string },
    data: {
      name,
      description,
      price: sellingPrice,
      comparePrice: pricing.mrp,
      discount: pricing.discount,
      stock: pricing.stock,
      category: sanitizedCategoryId
        ? { connect: { id: sanitizedCategoryId } }
        : { disconnect: true },
      images,
      sku: sku || null,
      wholesalePrice: pricing.wholesalePrice,
    },
    include: { category: true }
  });

  return res.status(200).json(
    new ApiResponse(200, product, 'Product updated successfully')
  );
});

export const createCategory = asyncHandler(async (req: Request, res: Response) => {
  const { name, description, image } = req.body;
  
  const slug = name.toLowerCase().replace(/ /g, '-').replace(/[^\w-]+/g, '');
  
  const category = await prisma.category.create({
    data: {
      name,
      slug,
      description,
      image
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

  const category = await prisma.category.update({
    where: { id },
    data: {
      ...(finalName && { name: finalName, slug }),
      ...(description !== undefined && { description }),
      ...(image !== undefined && { image }),
    }
  });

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
  await prisma.product.updateMany({
    where: { categoryId: existing.id },
    data: { categoryId: null }
  });

  await prisma.category.delete({ where: { id } });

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

  return res.status(200).json(
    new ApiResponse(200, {}, 'Products reassigned successfully')
  );
});

