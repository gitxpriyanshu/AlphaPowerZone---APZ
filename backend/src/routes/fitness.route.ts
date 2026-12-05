import { Router } from 'express';
import { analyzeFitness, getMyPlans, getMyPlan, deleteMyPlan } from '../controllers/fitness.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { aiRateLimiter, userRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

// All fitness routes are protected
router.use(verifyJWT);

router.post('/analyze', aiRateLimiter, analyzeFitness);
// Plans are saved automatically when generated.
router.get('/plans', userRateLimiter, getMyPlans);
router.get('/plans/:id', userRateLimiter, getMyPlan);
router.delete('/plans/:id', userRateLimiter, deleteMyPlan);

export default router;
