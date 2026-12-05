import { Router } from 'express';
import * as analyticsController from '../controllers/analytics.controller.js';
import { verifyOwnerJWT, requirePermission } from '../middlewares/ownerAuth.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { cartRecoveryStats } from '../services/cartReminder.service.js';
import { reorderStats } from '../services/reorder.service.js';
import { gstReport, gstCsv } from '../services/gstReport.service.js';

const router = Router();

router.use(verifyOwnerJWT);

router.get('/overview', requirePermission('reports'), analyticsController.getOverview);
router.get('/revenue', requirePermission('reports'), analyticsController.getRevenueChart);
router.get('/top-products', requirePermission('reports'), analyticsController.getTopProducts);
router.get('/order-status', requirePermission('reports'), analyticsController.getOrderStatus);
router.get('/customers', requirePermission('customers'), analyticsController.getCustomers);
router.get('/all-orders', requirePermission('orders'), analyticsController.getAllOrders);
// Abandoned-cart reminders sent and orders that followed (?days=30)
router.get(
  '/cart-recovery',
  requirePermission('reports'),
  asyncHandler(async (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    res.json(new ApiResponse(200, await cartRecoveryStats(days), 'ok'));
  })
);
// "Running low? Reorder" reminders sent and the orders that followed (?days=30)
router.get(
  '/reorder-reminders',
  requirePermission('reports'),
  asyncHandler(async (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    res.json(new ApiResponse(200, await reorderStats(days), 'ok'));
  })
);

// Monthly GST report (?month=2026-12) and its CSV files (?part=sales|returns|b2cs|b2cl|hsn)
router.get(
  '/gst',
  requirePermission('reports'),
  asyncHandler(async (req, res) => {
    const rep = await gstReport(typeof req.query.month === 'string' ? req.query.month : undefined);
    // The screen only needs the summaries; invoice-by-invoice detail is in the CSV files.
    const { invoices, credits, ...summary } = rep;
    res.set('Cache-Control', 'no-store').json(new ApiResponse(200, summary, 'ok'));
  })
);
router.get(
  '/gst.csv',
  requirePermission('reports'),
  asyncHandler(async (req, res) => {
    const part = String(req.query.part || 'sales');
    if (!['sales', 'returns', 'b2cs', 'b2cl', 'hsn'].includes(part)) {
      throw new ApiError(400, 'Unknown file. Use sales, returns, b2cs, b2cl or hsn.');
    }
    const rep = await gstReport(typeof req.query.month === 'string' ? req.query.month : undefined);
    const csv = gstCsv(rep, part);
    res
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="apz-gst-${rep.month}-${part}.csv"`)
      .set('Cache-Control', 'no-store')
      .send(csv);
  })
);

export default router;
