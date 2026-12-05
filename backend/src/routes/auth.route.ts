import { Router } from 'express';
import { sendOtp, verifyOtp } from '../controllers/otp.controller.js';
import { register, login, refreshAccessToken, getProfile, updateProfile, changePassword, forgotPassword, resetPassword } from '../controllers/auth.controller.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { z } from 'zod';
import { loginRateLimiter, userRateLimiter, otpSendIpLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

const registerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
    email: z.string().trim().email('Invalid email address').max(254),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  }),
});

const loginSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(1, 'Password is required'),
  }),
});

const updateProfileSchema = z.object({
  body: z.object({
    name: z.string().min(2, 'Name must be at least 2 characters').optional(),
    email: z.string().email('Invalid email address').optional(),
    phone: z.string().min(10, 'Invalid phone number').optional(),
    currentPassword: z.string().max(128).optional(),
  }),
});

const newPassword = z.string().min(8, 'Password must be at least 8 characters').max(128);
const changePasswordSchema = z.object({
  body: z.object({ currentPassword: z.string().max(128).optional(), newPassword }),
});
const forgotPasswordSchema = z.object({
  body: z.object({ email: z.string().trim().email('Invalid email address').max(254) }),
});
const resetPasswordSchema = z.object({
  body: z.object({ token: z.string().min(20).max(200), password: newPassword }),
});

router.post('/register', loginRateLimiter, validate(registerSchema), register);
router.post('/signup', loginRateLimiter, validate(registerSchema), register); // Alias for frontend compatibility
router.post('/login', loginRateLimiter, validate(loginSchema), login);
router.post('/signin', loginRateLimiter, validate(loginSchema), login); // Alias for frontend compatibility
router.post('/refresh-token', loginRateLimiter, refreshAccessToken);
// Mobile OTP login / sign-up (and adding a mobile to a logged-in account)
router.post('/otp/send', otpSendIpLimiter, loginRateLimiter, sendOtp);
router.post('/otp/verify', loginRateLimiter, verifyOtp);
router.get('/me', verifyJWT, getProfile);
router.patch('/update-profile', verifyJWT, userRateLimiter, validate(updateProfileSchema), updateProfile);
router.post('/change-password', verifyJWT, loginRateLimiter, validate(changePasswordSchema), changePassword);
router.post('/forgot-password', otpSendIpLimiter, loginRateLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', loginRateLimiter, validate(resetPasswordSchema), resetPassword);

export default router;
