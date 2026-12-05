import { Router } from 'express';
import { auditAdminChanges } from '../middlewares/audit.middleware.js';
import productRoutes from './product.route.js';
import wishlistRoutes from './wishlist.route.js';
import reviewRoutes from './review.route.js';
import pincodeRoutes from './pincode.route.js';
import analyticsRoutes from './analytics.route.js';
import addressRoutes from './address.route.js';
import orderRoutes from './order.route.js';
import paymentRoutes from './payment.route.js';
import trackerRoutes from './tracker.route.js';
import authRoutes from './auth.route.js';
import ownerRoutes from './owner.route.js';
import fitnessRoutes from './fitness.route.js';
import uploadRoutes from './upload.route.js';
import logisticsRoutes from './logistics.route.js';
import couponRoutes from './coupon.route.js';
import returnRoutes from './return.route.js';
import cartRoutes from './cart.route.js';
import seoRoutes from './seo.route.js';
import stockAlertRoutes from './stockAlert.route.js';
import sizeChartRoutes from './sizeChart.route.js';
import questionRoutes from './question.route.js';
import comboRoutes from './combo.route.js';
import rewardsRoutes from './rewards.route.js';
import giftCardRoutes from './giftCard.route.js';
import { sitemap } from '../controllers/seo.controller.js';

const router = Router();

// Record every successful admin change in the activity log.
router.use(auditAdminChanges);

router.use('/users', authRoutes);
router.use('/auth', authRoutes); // Alias for frontend compatibility
router.use('/owners', ownerRoutes);
router.use('/products', productRoutes);
router.use('/wishlist', wishlistRoutes);
router.use('/reviews', reviewRoutes);
router.use('/pincode', pincodeRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/addresses', addressRoutes);
router.use('/orders', orderRoutes);
router.use('/payments', paymentRoutes);
router.use('/tracker', trackerRoutes);
router.use('/fitness', fitnessRoutes);
router.use('/uploads', uploadRoutes);
router.use('/logistics', logisticsRoutes);
router.use('/coupons', couponRoutes);
router.use('/returns', returnRoutes);
router.use('/cart', cartRoutes);
router.use('/stock-alerts', stockAlertRoutes);
router.use('/size-charts', sizeChartRoutes);
router.use('/questions', questionRoutes);
router.use('/combos', comboRoutes);
router.use('/rewards', rewardsRoutes);
router.use('/gift-cards', giftCardRoutes);

router.use('/seo', seoRoutes);
router.get('/sitemap.xml', sitemap);

export default router;
