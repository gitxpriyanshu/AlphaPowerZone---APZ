import { Router } from 'express';
import { validate } from '../middlewares/validate.middleware.js';
import { stockAlertLimiter } from '../middlewares/rateLimit.middleware.js';
import { subscribeSchema } from '../services/stockAlert.service.js';
import { createStockAlert } from '../controllers/stockAlert.controller.js';

const router = Router();

// Guests can ask too (no login), so it is limited per network.
router.post('/', stockAlertLimiter, validate(subscribeSchema), createStockAlert);

export default router;
