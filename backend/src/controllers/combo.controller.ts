import { Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { comboSchema, comboService, checkCart, togetherFor, productCards } from '../services/combo.service.js';

const parse = <T>(schema: z.ZodType<T>, body: unknown) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues[0]?.message || 'Check the details');
  return r.data;
};

const cartSchema = z.object({
  cartItems: z
    .array(z.object({ productId: z.string().min(1).max(64), variantId: z.string().min(1).max(64).optional().nullable(), qty: z.coerce.number().int().min(1).max(10) }))
    .max(50),
});

/** POST /combos/check — combo savings for a cart (guests too), and combos one product away. */
export const checkCombos = asyncHandler(async (req: Request, res: Response) => {
  const { cartItems } = parse(cartSchema, req.body);
  res.json(new ApiResponse(200, await checkCart(cartItems)));
});

/** GET /products/:id/together — combos with this product and what shoppers buy with it. */
export const getTogether = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await togetherFor(String(req.params.id))));
});

/** GET /products/cards?ids=a,b,c — products for "Recently viewed" (active ones, same order). */
export const getProductCards = asyncHandler(async (req: Request, res: Response) => {
  const ids = [...new Set(String(req.query.ids || '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9]{10,40}$/i.test(s)))].slice(0, 24);
  res.json(new ApiResponse(200, await productCards(ids)));
});

export const listCombos = asyncHandler(async (_req: Request, res: Response) => {
  res.json(new ApiResponse(200, await comboService.list()));
});

export const comboIdeas = asyncHandler(async (_req: Request, res: Response) => {
  res.json(new ApiResponse(200, await comboService.ideas()));
});

export const createCombo = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(new ApiResponse(201, await comboService.create(parse(comboSchema, req.body)), 'Combo saved'));
});

export const updateCombo = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await comboService.update(String(req.params.id), parse(comboSchema, req.body)), 'Combo saved'));
});

export const setComboActive = asyncHandler(async (req: Request, res: Response) => {
  const { isActive } = parse(z.object({ isActive: z.boolean() }), req.body);
  res.json(new ApiResponse(200, await comboService.setActive(String(req.params.id), isActive), isActive ? 'Combo is live' : 'Combo paused'));
});

export const deleteCombo = asyncHandler(async (req: Request, res: Response) => {
  await comboService.remove(String(req.params.id));
  res.json(new ApiResponse(200, null, 'Combo deleted'));
});
