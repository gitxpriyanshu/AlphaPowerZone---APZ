import { Router } from 'express';
import { signin, logout, me, changePassword, listStaff, createStaff, updateStaff, resetStaffPassword, listAudit } from '../controllers/owner.controller.js';
import { verifyOwnerJWT, adminWith } from '../middlewares/ownerAuth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { z } from 'zod';
import { ownerLoginRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

const signinSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(1, 'Password is required'),
    // Required only for the owner account (checked in the controller); staff don't have one.
    secretKey: z.string().optional(),
  }),
});

router.post('/signin', ownerLoginRateLimiter, validate(signinSchema), signin);
router.post('/logout', logout);

router.get('/me', verifyOwnerJWT, me);
router.post('/change-password', verifyOwnerJWT, changePassword);

// Staff management and the activity log: owner only ("staff" permission).
router.get('/staff', ...adminWith('staff'), listStaff);
router.post('/staff', ...adminWith('staff'), createStaff);
router.put('/staff/:id', ...adminWith('staff'), updateStaff);
router.post('/staff/:id/reset-password', ...adminWith('staff'), resetStaffPassword);
router.get('/audit', ...adminWith('staff'), listAudit);

export default router;
