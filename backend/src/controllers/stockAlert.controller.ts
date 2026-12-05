import jwt from 'jsonwebtoken';
import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { env } from '../config/env.js';
import { subscribe, stockAlertReport } from '../services/stockAlert.service.js';

/** The logged-in customer, if the request carries a valid customer token (guests are fine too). */
const customerId = (req: Request): string | null => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return null;
  try {
    const d = jwt.verify(token, env.JWT_SECRET) as { id?: string; type?: string; role?: string };
    return d.id && d.type !== 'refresh' && d.role !== 'owner' ? d.id : null;
  } catch {
    return null;
  }
};

/** POST /stock-alerts { variantId, email?, mobile? }: "notify me when this is back". */
export const createStockAlert = asyncHandler(async (req: Request, res: Response) => {
  const result = await subscribe({ ...req.body, userId: customerId(req) });
  const by = [result.email && 'email', result.whatsapp && 'WhatsApp'].filter(Boolean).join(' and ');
  res.status(201).json(new ApiResponse(201, result, `Done. We'll tell you by ${by} when it's back.`));
});

/** GET /products/stock-alerts (catalog): items customers are waiting for. */
export const getStockAlertReport = asyncHandler(async (req: Request, res: Response) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  res.json(new ApiResponse(200, await stockAlertReport(days)));
});
