import { Router } from 'express';
import * as analyticsController from '../controllers/analytics.controller.js';
import { verifyOwnerJWT, requirePermission } from '../middlewares/ownerAuth.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { cartRecoveryStats } from '../services/cartReminder.service.js';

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

export default router;
