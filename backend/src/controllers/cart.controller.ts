import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { getCart, replaceCart, getPreferences, updatePreferences, unsubscribe } from '../services/cart.service.js';

/** GET /cart — the saved cart (used to merge carts when a customer logs in on another device). */
export const getMyCart = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, { items: await getCart(req.user!.id!) }, 'ok'));
});

/** PUT /cart { items: [{ variantId, qty }] } — save the browser's cart. */
export const putMyCart = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, await replaceCart(req.user!.id!, req.body.items), 'Cart saved'));
});

/** GET /cart/preferences — reminder settings shown on the profile page. */
export const getMyPreferences = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, await getPreferences(req.user!.id!), 'ok'));
});

/** PATCH /cart/preferences { emailCartReminders?, whatsappOffers? } */
export const patchMyPreferences = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, await updatePreferences(req.user!.id!, req.body), 'Preferences saved'));
});

/** POST /cart/unsubscribe { u, t, k? } — one-click "stop cart (or k=reorder) reminder emails" (signed link, no login). */
export const unsubscribeReminders = asyncHandler(async (req: Request, res: Response) => {
  // Mail apps doing RFC 8058 one-click send the ids in the query string.
  const u = String(req.body?.u || req.query.u || '');
  const t = String(req.body?.t || req.query.t || '');
  const kind = String(req.body?.k || req.query.k || '') === 'reorder' ? 'reorder' : 'cart';
  await unsubscribe(u, t, kind);
  return res.json(new ApiResponse(200, {}, kind === 'reorder' ? 'You will not get reorder reminder emails any more' : 'You will not get cart reminder emails any more'));
});
