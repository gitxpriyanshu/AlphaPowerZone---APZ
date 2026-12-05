import { Router } from 'express';
import * as c from '../controllers/question.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { publicRateLimiter, userRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { publicCache } from '../middlewares/publicCache.middleware.js';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { askSchema, answerSchema } from '../services/question.service.js';

const router = Router();

// Staff: support (customers) and catalog managers answer product questions.
router.get('/admin', ...adminWith('customers', 'catalog'), c.listAdminQuestions);
router.get('/admin/count', ...adminWith('customers', 'catalog'), c.pendingQuestionCount);
router.patch('/admin/:id', ...adminWith('customers', 'catalog'), validate(answerSchema), c.answerQuestion);
router.delete('/admin/:id', ...adminWith('customers', 'catalog'), c.deleteQuestion);

router.get('/product/:productId', publicRateLimiter, publicCache, c.listProductQuestions);
router.get('/product/:productId/mine', verifyJWT, userRateLimiter, c.listMyQuestions);
router.post('/product/:productId', verifyJWT, userRateLimiter, validate(askSchema), c.askQuestion);
router.delete('/:id', verifyJWT, userRateLimiter, c.deleteMyQuestion);

export default router;
