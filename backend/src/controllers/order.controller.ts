import { Request, Response } from 'express';
import { amountDue } from '../utils/money.js';
import { orderService } from '../services/order.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { OrderStatus } from '@prisma/client';
import prisma from '../config/database.js';
import { renderInvoicePdf } from '../services/invoice.service.js';
import { codStatus, codRespond } from '../services/cod.service.js';
import { createRefund, settleOrderAfterRefund, refundedSoFar } from '../services/refund.service.js';
import { buyAgain, reorderItems } from '../services/reorder.service.js';

export const getMyOrders = asyncHandler(async (req: Request, res: Response) => {
  const result = await orderService.getUserOrders(req.user!.id!);
  return res.status(200).json(new ApiResponse(200, result, 'Orders fetched successfully'));
});

export const getOrderDetails = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const isOwner = !!req.owner;
  const result = await orderService.getOrderById(req.user?.id || '', id as string, isOwner);
  return res.status(200).json(new ApiResponse(200, result, 'Order details fetched'));
});

export const trackGuestOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId, email } = req.body;
  if (!orderId || !email) throw new ApiError(400, 'Order ID and Email are required');
  const result = await orderService.trackGuestOrder(orderId, email);
  return res.status(200).json(new ApiResponse(200, result, 'Order tracked successfully'));
});

export const updateOrderStatus = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { status, note } = req.body;
  const result = await orderService.updateStatus(id as string, status as OrderStatus, note);
  return res.status(200).json(new ApiResponse(200, result, 'Order status updated successfully'));
});

export const cancelOrder = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const result = await orderService.cancelOrder(req.user!.id!, id as string);
  return res.status(200).json(new ApiResponse(200, result, 'Order cancelled successfully'));
});

/** GET /orders/:id/invoice — PDF for the customer who placed the order, or for the owner. */
export const downloadInvoice = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!req.owner) {
    const order = await prisma.order.findUnique({ where: { id }, select: { userId: true } });
    if (!order || order.userId !== req.user?.id) throw new ApiError(404, 'Order not found');
  }
  const { buffer, invoiceNumber } = await renderInvoicePdf(id);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Invoice-${invoiceNumber.replace(/[^\w-]+/g, '-')}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.send(buffer);
});

export const getCodConfirmation = asyncHandler(async (req: Request, res: Response) => {
  const result = await codStatus(req.params.id as string, String(req.query.t || ''));
  return res.status(200).json(new ApiResponse(200, result, 'ok'));
});

export const respondCodConfirmation = asyncHandler(async (req: Request, res: Response) => {
  const action = req.body?.action;
  if (action !== 'confirm' && action !== 'cancel') throw new ApiError(400, 'Choose confirm or cancel');
  const result = await codRespond(req.params.id as string, String(req.body?.token || ''), action);
  return res.status(200).json(new ApiResponse(200, result, action === 'confirm' ? 'Order confirmed. Thank you!' : 'Order cancelled'));
});

/**
 * POST /orders/:id/refund (owner) — refund a cancelled/returned prepaid order, fully or partly.
 * Body: { method: 'RAZORPAY' | 'MANUAL', amount?, reference? } (amount defaults to whatever is left).
 */
export const refundOrder = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new ApiError(404, 'Order not found');
  const method = req.body?.method === 'MANUAL' ? 'MANUAL' : 'RAZORPAY';
  const left = Math.round((amountDue(order) - (await refundedSoFar(id))) * 100) / 100;
  const amount = req.body?.amount ? Number(req.body.amount) : left;
  const refund = await createRefund({ orderId: id, amount, method, reference: req.body?.reference, note: 'Order refund' });
  await settleOrderAfterRefund(id);
  return res.status(200).json(new ApiResponse(200, refund, 'Refund recorded'));
});

/** GET /orders/buy-again — products this customer bought, with today's prices. */
export const getBuyAgain = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, await buyAgain(req.user!.id!), 'ok'));
});

/** GET /orders/reorder?u=&t=&i=a,b — items from a reorder reminder, to put back in the cart. */
export const getReorderItems = asyncHandler(async (req: Request, res: Response) => {
  const ids = String(req.query.i || '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9]{10,40}$/i.test(s));
  return res.json(new ApiResponse(200, await reorderItems(String(req.query.u || ''), String(req.query.t || ''), ids), 'ok'));
});
