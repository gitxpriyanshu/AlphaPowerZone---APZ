import { Router } from 'express';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { userRateLimiter, loginRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { cartSchema, preferencesSchema } from '../services/cart.service.js';
import { getMyCart, putMyCart, getMyPreferences, patchMyPreferences, unsubscribeReminders } from '../controllers/cart.controller.js';

const router = Router();

router.post('/unsubscribe', loginRateLimiter, unsubscribeReminders);

router.get('/', verifyJWT, userRateLimiter, getMyCart);
router.put('/', verifyJWT, userRateLimiter, validate(cartSchema), putMyCart);
router.get('/preferences', verifyJWT, userRateLimiter, getMyPreferences);
router.patch('/preferences', verifyJWT, userRateLimiter, validate(preferencesSchema), patchMyPreferences);

export default router;
