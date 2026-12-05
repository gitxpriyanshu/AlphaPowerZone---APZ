import { Router } from 'express';
import * as orderController from '../controllers/order.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { adminWith, optionalOwner } from '../middlewares/ownerAuth.middleware.js';
import { userRateLimiter, publicRateLimiter, loginRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

// User routes
router.get('/my-orders', verifyJWT, userRateLimiter, orderController.getMyOrders);
// "Buy again" list, and the one-tap reorder link from a reminder (signed, no login needed)
router.get('/buy-again', verifyJWT, userRateLimiter, orderController.getBuyAgain);
router.get('/reorder', publicRateLimiter, orderController.getReorderItems);
// Per-IP login limiter: order number + email guesses are throttled like passwords.
router.post('/track-guest', loginRateLimiter, orderController.trackGuestOrder);
// COD confirmation link from WhatsApp/email (signed token, no login needed)
router.get('/:id/cod-confirmation', publicRateLimiter, orderController.getCodConfirmation);
router.post('/:id/cod-confirmation', publicRateLimiter, orderController.respondCodConfirmation);
router.get('/:id/tracking', verifyJWT, userRateLimiter, orderController.getOrderDetails);
router.post('/:id/cancel', verifyJWT, userRateLimiter, orderController.cancelOrder);
// Invoice PDF: the owner (owner token) or the customer who placed the order.
router.get(
  '/:id/invoice',
  optionalOwner,
  (req, res, next) => (req.owner ? next() : verifyJWT(req, res, next)),
  userRateLimiter,
  orderController.downloadInvoice
);

// Owner routes
router.patch('/:id/status', ...adminWith('orders'), orderController.updateOrderStatus);
router.post('/:id/refund', ...adminWith('refunds'), orderController.refundOrder);

export default router;
