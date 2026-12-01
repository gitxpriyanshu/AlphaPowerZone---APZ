import { Router } from 'express';
import { analyzeFitness, saveFitnessPlan } from '../controllers/fitness.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { aiRateLimiter, userRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

// All fitness routes are protected
router.use(verifyJWT);

router.post('/analyze', aiRateLimiter, analyzeFitness);
router.post('/save-plan', userRateLimiter, saveFitnessPlan);

export default router;
