import { Router } from 'express';
import * as reviewController from '../controllers/review.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { createReviewSchema, updateReviewSchema } from '../validators/review.validator.js';
import { publicRateLimiter, userRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

router.get('/product/:productId', publicRateLimiter, reviewController.getProductReviews);

router.post(
  '/:productId',
  verifyJWT,
  userRateLimiter,
  validate(createReviewSchema),
  reviewController.createReview
);

router.put(
  '/:reviewId',
  verifyJWT,
  userRateLimiter,
  validate(updateReviewSchema),
  reviewController.updateReview
);

router.delete(
  '/:reviewId',
  verifyJWT,
  userRateLimiter,
  reviewController.deleteReview
);

export default router;
