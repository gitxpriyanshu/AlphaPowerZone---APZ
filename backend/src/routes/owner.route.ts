import { Router } from 'express';
import { signin, logout, me, changePassword, listStaff, createStaff, updateStaff, resetStaffPassword, listAudit } from '../controllers/owner.controller.js';
import { verifyOwnerJWT, adminWith } from '../middlewares/ownerAuth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { z } from 'zod';
import { ownerLoginRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { env } from '../config/env.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { isEmailConfigured } from '../services/notification.service.js';
import { isWhatsAppConfigured } from '../services/msg91.service.js';
import { isShiprocketConfigured } from '../services/shiprocket.service.js';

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
// Which outside services are switched on (yes/no only, never the keys), for Settings → Store setup.
router.get('/setup-status', ...adminWith('staff'), (_req, res) => {
  res.json(
    new ApiResponse(200, {
      onlinePayments: !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
      email: isEmailConfigured(),
      ownerOrderAlerts: !!env.OWNER_NOTIFY_EMAIL,
      smsLoginCodes: !!(env.MSG91_AUTHKEY && env.MSG91_OTP_TEMPLATE_ID),
      whatsapp: isWhatsAppConfigured(),
      shipping: isShiprocketConfigured(),
      imageUploads: !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET),
      gstInvoices: !!(env.SELLER_GSTIN && env.SELLER_STATE),
      aiFitnessPlans: !!env.PYTHON_AI_SERVICE_URL,
      errorMonitoring: !!env.SENTRY_DSN,
      sharedCache: !!env.REDIS_URL,
    })
  );
});

export default router;
