import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  PORT: z.string().default('3007'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url('Invalid database URL'),
  JWT_SECRET: z.string().min(32, 'JWT secret must be at least 32 characters'),
  CORS_ORIGIN: z.string().min(1, 'CORS origin is required'),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // Second factor for the owner/admin login. Owner login is disabled until this is set.
  OWNER_SECRET_KEY: z.string().optional(),
  FRONTEND_URL: z.string().optional(),
  /** Public storefront address for canonical links, share previews and the sitemap (e.g. https://www.yourstore.in). */
  SITE_URL: z.string().url().optional(),
  PYTHON_AI_SERVICE_URL: z.string().optional(),
  AI_SERVICE_API_KEY: z.string().optional(),

  // Seller details printed on invoices. Without SELLER_GSTIN the PDF is an "Order Receipt", not a tax invoice.
  SELLER_LEGAL_NAME: z.string().optional(),
  SELLER_GSTIN: z.string().optional(),
  SELLER_ADDRESS: z.string().optional(),
  /** State of the seller's GST registration, e.g. "Rajasthan". Decides CGST+SGST vs IGST. */
  SELLER_STATE: z.string().optional(),
  SELLER_FSSAI: z.string().optional(),
  SELLER_SUPPORT_EMAIL: z.string().optional(),
  SELLER_SUPPORT_PHONE: z.string().optional(),
  INVOICE_PREFIX: z.string().max(10).default('APZ'),

  // Outgoing email (any SMTP provider: Brevo, Zoho, Amazon SES, Gmail Workspace...). Emails are skipped when unset.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** e.g. "AlphaPowerZone <orders@yourdomain.in>" */
  MAIL_FROM: z.string().optional(),
  /** Where new-order alerts for the owner go (comma-separated). */
  OWNER_NOTIFY_EMAIL: z.string().optional(),

  // Courier booking through Shiprocket. Shipping features are off until EMAIL/PASSWORD/PICKUP are set.
  /** The API user's email/password (Shiprocket panel > Settings > API), not your panel login. */
  SHIPROCKET_EMAIL: z.string().optional(),
  SHIPROCKET_PASSWORD: z.string().optional(),
  /** Pickup location name exactly as saved in Shiprocket (Settings > Pickup Addresses), e.g. "Primary". */
  SHIPROCKET_PICKUP_LOCATION: z.string().optional(),
  SHIPROCKET_PICKUP_PINCODE: z.string().regex(/^\d{6}$/).optional(),
  /** Security token you type in Shiprocket > Settings > API > Webhooks; sent back to us as x-api-key. */
  SHIPROCKET_WEBHOOK_TOKEN: z.string().optional(),
  SHIPROCKET_BASE_URL: z.string().url().default('https://apiv2.shiprocket.in/v1/external'),
  /** Used when a product has no weight set. */
  DEFAULT_ITEM_WEIGHT_GRAMS: z.coerce.number().int().positive().default(500),
  /** Box size in cm, "LxBxH". */
  DEFAULT_PACKAGE_CM: z.string().regex(/^\d+(\.\d+)?x\d+(\.\d+)?x\d+(\.\d+)?$/).default('25x20x10'),
  /** Optional cap on Cash on Delivery order value (RTO risk), in rupees. */
  COD_MAX_ORDER_VALUE: z.coerce.number().positive().optional(),

  // SMS + WhatsApp through MSG91 (control.msg91.com). Each feature is off until its template is set.
  MSG91_AUTHKEY: z.string().optional(),
  MSG91_BASE_URL: z.string().url().default('https://control.msg91.com/api/v5'),
  /** DLT-approved SMS template (MSG91 "template id") for login codes. Use ##var1## (or ##otp##) for the code. */
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  /** Your WhatsApp Business number connected in MSG91, with country code, e.g. 919876543210. */
  MSG91_WA_NUMBER: z.string().optional(),
  /** Approved WhatsApp template names (see docs/whatsapp-templates.md for the text and variables). */
  WA_TPL_ORDER_CONFIRMED: z.string().optional(),
  WA_TPL_COD_CONFIRM: z.string().optional(),
  WA_TPL_ORDER_SHIPPED: z.string().optional(),
  WA_TPL_ORDER_DELIVERED: z.string().optional(),
  WA_TPL_ORDER_CANCELLED: z.string().optional(),
  /** Marketing template for abandoned-cart reminders (sent only to customers who turned on WhatsApp offers). */
  WA_TPL_CART_REMINDER: z.string().optional(),
  /** Utility template for "back in stock" messages (sent only to customers who asked and gave their number). */
  WA_TPL_BACK_IN_STOCK: z.string().optional(),
  /** Marketing template for "running low? reorder" messages: {{1}} first name, {{2}} product, {{3}} reorder link. */
  WA_TPL_REORDER: z.string().optional(),
  WA_TPL_LANGUAGE: z.string().default('en'),

  /** Days after delivery during which customers can ask for a return/exchange. */
  RETURN_WINDOW_DAYS: z.coerce.number().int().min(0).max(60).default(7),
  /** How long a gift card can be used, in months */
  GIFT_CARD_VALID_MONTHS: z.coerce.number().int().min(1).max(120).default(12),
  /** Where returned parcels go (Shiprocket reverse pickup). Falls back to the seller/pickup details. */
  RETURN_NAME: z.string().optional(),
  RETURN_ADDRESS: z.string().optional(),
  RETURN_CITY: z.string().optional(),
  RETURN_STATE: z.string().optional(),
  RETURN_PINCODE: z.string().regex(/^\d{6}$/).optional(),
  RETURN_PHONE: z.string().optional(),

  /** Abandoned-cart reminders (email, plus WhatsApp for customers who opted in). Set to "false" to stop them. */
  CART_REMINDERS_ENABLED: z.enum(['true', 'false']).default('true'),
  /** Minutes after the cart last changed before the first and second reminder. */
  CART_REMINDER_FIRST_MINUTES: z.coerce.number().int().min(5).default(60),
  CART_REMINDER_SECOND_MINUTES: z.coerce.number().int().min(10).default(24 * 60),
  /** How often the reminder job checks for abandoned carts. */
  CART_REMINDER_CHECK_MINUTES: z.coerce.number().int().min(1).max(120).default(10),
  /** Optional coupon code mentioned in the second reminder (create it in the dashboard first). */
  CART_REMINDER_COUPON: z.string().max(30).optional(),

  /** "Running low? Reorder" reminders for refill products (supplements). Set to "false" to stop them. */
  REORDER_REMINDERS_ENABLED: z.enum(['true', 'false']).default('true'),
  /** Remind this many days before a product is expected to run out. */
  REORDER_LEAD_DAYS: z.coerce.number().int().min(0).max(30).default(5),
  /** How often the reorder job runs. */
  REORDER_CHECK_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(60),

  /**
   * Supplement expiry. Stock closer than EXPIRY_MIN_SHELF_DAYS to its best-before date is hidden
   * from the shop and can't be bought (EXPIRY_AUTO_HIDE=false only blocks checkout). The owner gets
   * a daily email listing hidden stock and stock expiring within EXPIRY_ALERT_DAYS.
   */
  EXPIRY_MIN_SHELF_DAYS: z.coerce.number().int().min(0).max(365).default(30),
  EXPIRY_ALERT_DAYS: z.coerce.number().int().min(1).max(730).default(90),
  EXPIRY_AUTO_HIDE: z.enum(['true', 'false']).default('true'),

  /** "Notify me when back in stock". Set to "false" to stop sending (requests are still saved). */
  STOCK_ALERTS_ENABLED: z.enum(['true', 'false']).default('true'),
  /** How often the job looks for items that are back in stock. */
  STOCK_ALERT_CHECK_MINUTES: z.coerce.number().int().min(1).max(120).default(5),
  /** Requests older than this are dropped without a message (the customer has likely moved on). */
  STOCK_ALERT_EXPIRE_DAYS: z.coerce.number().int().min(7).max(365).default(90),

  /** Error tracking (sentry.io). Errors are only logged when unset. */
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  /** Set automatically by Render: the deployed git commit, used as the release/version. */
  RENDER_GIT_COMMIT: z.string().optional(),
  /**
   * Shared Redis (e.g. Upstash, Render Key Value) for rate limits, so limits hold across several
   * backend instances and restarts. Without it, limits are kept in memory (fine for one instance).
   */
  REDIS_URL: z.string().url().optional(),
});

// Treat empty values (e.g. `SMTP_PORT=` copied from .env.example) as not set.
const _env = envSchema.safeParse(
  Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ''))
);

if (!_env.success) {
  console.error('❌ Invalid environment variables:', _env.error.format());
  process.exit(1);
}

export const env = _env.data;

/** Browser origins allowed to call the API (comma-separated CORS_ORIGIN + FRONTEND_URL). */
export const allowedOrigins: string[] = [
  'https://alpha-power-zone-apz.vercel.app', // current production frontend
  ...env.CORS_ORIGIN.split(','),
  ...(env.FRONTEND_URL ? env.FRONTEND_URL.split(',') : []),
]
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);
