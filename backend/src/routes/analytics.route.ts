import { Router } from 'express';
import * as analyticsController from '../controllers/analytics.controller.js';
import { verifyOwnerJWT, requirePermission } from '../middlewares/ownerAuth.middleware.js';

const router = Router();

router.use(verifyOwnerJWT);

router.get('/overview', requirePermission('reports'), analyticsController.getOverview);
router.get('/revenue', requirePermission('reports'), analyticsController.getRevenueChart);
router.get('/top-products', requirePermission('reports'), analyticsController.getTopProducts);
router.get('/order-status', requirePermission('reports'), analyticsController.getOrderStatus);
router.get('/customers', requirePermission('customers'), analyticsController.getCustomers);
router.get('/all-orders', requirePermission('orders'), analyticsController.getAllOrders);

export default router;
