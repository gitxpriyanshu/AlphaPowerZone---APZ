import { Router } from 'express';
import * as paymentController from '../controllers/payment.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { checkoutRateLimiter, userRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { checkoutSchema, quoteSchema } from '../services/payment.service.js';

const router = Router();

router.post('/create-order', verifyJWT, checkoutRateLimiter, validate(checkoutSchema), paymentController.createOrder);
router.post('/quote', verifyJWT, userRateLimiter, validate(quoteSchema), paymentController.quote);
router.post('/verify', verifyJWT, checkoutRateLimiter, paymentController.verifyPayment);
router.post('/cod-order', verifyJWT, checkoutRateLimiter, validate(checkoutSchema), paymentController.createCODOrder);
router.post('/pay-existing', verifyJWT, checkoutRateLimiter, paymentController.payExistingOrder);
// Raw body is attached for this path in app.ts; no auth (Razorpay calls it), signature checked inside.
router.post('/webhook', paymentController.webhook);

export default router;
