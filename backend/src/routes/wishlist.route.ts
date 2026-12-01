import { Router } from 'express';
import * as wishlistController from '../controllers/wishlist.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { userRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

router.use(verifyJWT);
router.use(userRateLimiter);

router.get('/', wishlistController.getWishlist);
router.post('/:productId', wishlistController.toggleWishlist);
router.delete('/:productId', wishlistController.removeFromWishlist);
router.delete('/', wishlistController.clearWishlist);

export default router;
