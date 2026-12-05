# APZ launch checklist

Tick each box as you go (`[ ]` → `[x]`). Work top to bottom: later steps depend on earlier ones.
Anything marked **(required)** blocks launch; the rest makes launch day smoother.

After every deploy, run the smoke test (read-only, safe on the live site):
```bash
node scripts/smoke-test.mjs https://alpha-power-zone-apz.vercel.app
```

> **Today's live site (5 Dec 2026, still on the old code):** the smoke test found that customers can see
> buying prices in the product list, and that any website can call the API. Both are fixed in PR #1 and later.
> Deploying the PRs is the most urgent item.

---

## 1. Accounts and security (do first)

- [ ] **(required)** Rotate every secret that was ever committed to the repository, then update Render:
  - [ ] `JWT_SECRET`: a new long random value (everyone gets logged out once; that's fine).
  - [ ] Neon database password: reset it in Neon, update `DATABASE_URL` / `DIRECT_URL`.
  - [ ] Razorpay, Cloudinary and AI-service keys.
- [ ] **(required)** Make the GitHub repository **private** (Settings → General → Danger zone).
- [ ] **(required)** Set `OWNER_SECRET_KEY` on Render (long random passkey). Save it in your password manager.
- [ ] Set your owner password: `cd backend && npm run owner:set-password`.
- [ ] Turn on 2-factor login for GitHub, Vercel, Render, Neon, Razorpay, Cloudinary, Shiprocket and MSG91.

## 2. Business and legal

Check the details with your CA. These are needed for Razorpay live mode, couriers and Indian e-commerce rules.

- [ ] **(required)** **FSSAI** licence/registration for selling supplements (resellers need it too).
- [ ] **(required)** **GST** registration (GSTIN).
- [ ] Buy stock only from brands or authorised distributors, and keep the purchase bills
      (authenticity complaints and returns depend on them).
- [ ] **(required)** Fill in `frontend/src/constants/business.ts` (shown on the Contact and policy pages and in the footer):
  - [ ] legal name
  - [ ] full address with PIN
  - [ ] GSTIN
  - [ ] FSSAI number
  - [ ] support email
  - [ ] support phone
  - [ ] WhatsApp number
  - [ ] **Grievance Officer** name, email and phone (mandatory under the E-Commerce Rules 2020)
- [ ] Read every policy page on the site (`/terms`, `/privacy`, `/refund-policy`, `/returns`, `/shipping`) and
      change anything that doesn't match how you will really work: return window, dispatch time, refund time.
- [ ] Same seller details on invoices: Render `SELLER_LEGAL_NAME`, `SELLER_GSTIN`, `SELLER_ADDRESS`,
      `SELLER_STATE`, `SELLER_FSSAI`, `SELLER_SUPPORT_EMAIL`, `SELLER_SUPPORT_PHONE`.

## 3. Domain and email

- [ ] Buy a domain (e.g. `apz.in`) and add it in Vercel → Project → Settings → Domains.
- [ ] After the domain works:
  - [ ] Render: `SITE_URL=https://<domain>`.
  - [ ] Render: add `https://<domain>` to `CORS_ORIGIN` and `FRONTEND_URL` (comma-separated, no trailing slash).
  - [ ] `frontend/public/robots.txt`: change the `Sitemap:` line to `https://<domain>/sitemap.xml`.
  - [ ] Vercel: `VITE_SITE_URL=https://<domain>`, then redeploy.
- [ ] Business email on the domain (Zoho Mail or Google Workspace), e.g. `support@<domain>`, `orders@<domain>`.
- [ ] **(required for emails to reach inboxes)** Email provider for order emails (Brevo, Zoho ZeptoMail or
      Amazon SES). Add their **SPF, DKIM and DMARC** records at your domain, then set Render `SMTP_HOST`, `SMTP_PORT`,
      `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (e.g. `APZ <orders@<domain>>`), `OWNER_NOTIFY_EMAIL`.

## 4. Payment, courier and messages

- [ ] **(required)** Razorpay: finish KYC and switch to **live mode**.
  - [ ] Render: live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`. Vercel: live `VITE_RAZORPAY_KEY_ID`.
  - [ ] Razorpay → Webhooks: URL `https://alphapowerzone-apz.onrender.com/api/v1/payments/webhook`, events
        `payment.captured`, `order.paid`, `payment.failed`; copy the secret into Render `RAZORPAY_WEBHOOK_SECRET`.
- [ ] **(required)** Shiprocket: finish KYC, add the pickup address.
  - [ ] Render: `SHIPROCKET_EMAIL` / `SHIPROCKET_PASSWORD` (an API user from Settings → API, not your login),
        `SHIPROCKET_PICKUP_LOCATION`, `SHIPROCKET_PICKUP_PINCODE`.
  - [ ] Shiprocket → Settings → Webhooks: URL `https://alphapowerzone-apz.onrender.com/api/v1/logistics/tracking-hook`
        with a token; put the same token in Render `SHIPROCKET_WEBHOOK_TOKEN`.
  - [ ] Return address: Render `RETURN_NAME`, `RETURN_ADDRESS`, `RETURN_CITY`, `RETURN_STATE`, `RETURN_PINCODE`, `RETURN_PHONE`.
  - [ ] Optional: `COD_MAX_ORDER_VALUE` (e.g. 5000) to limit COD risk.
- [ ] MSG91 (mobile OTP login + WhatsApp order updates):
  - [ ] SMS login code: DLT template approved, then Render `MSG91_AUTHKEY`, `MSG91_OTP_TEMPLATE_ID`.
  - [ ] WhatsApp number connected (`MSG91_WA_NUMBER`) and templates approved. Wording is in
        `docs/whatsapp-templates.md`. Put each approved name in its `WA_TPL_*` setting.
- [ ] Cloudinary: photo uploads work from the dashboard (upload one test photo after deploying).

## 5. Deploy the code

Do these in order. For each PR, merge it, then before (or right as) its backend goes live, run its SQL file.

- [ ] Run the database SQL files on Neon, **in this order**, each once (Neon → SQL Editor):
  - [ ] `2026-12-01_product_category_optional.sql`
  - [ ] `2026-12-02_phase1_brands_variants.sql`
  - [ ] `2026-12-03_phase2a_invoices_notifications.sql`
  - [ ] `2026-12-04_phase2b_shipping.sql`
  - [ ] `2026-12-05_phase2c_otp_whatsapp.sql`
  - [ ] `2026-12-06_phase2d_returns_coupons.sql`
  - [ ] `2026-12-07_phase2e_staff_audit.sql`
  - [ ] `2026-12-08_phase3b_plans_cart_reminders.sql`
  - Tip: first make a Neon **branch** (a copy) and run them there to rehearse.
- [ ] Merge PRs #1 → #11 in order (each one's "Deploy checklist" lists its settings).
- [ ] Render: Health Check Path `/api/health/live`.
- [ ] Vercel: `VITE_API_URL=https://alphapowerzone-apz.onrender.com/api/v1` (Production), redeploy.
- [ ] Run the smoke test. **No FAIL lines** before moving on.

## 6. Monitoring and backups

Full steps: `docs/operations.md`.

- [ ] Sentry: Render `SENTRY_DSN`, Vercel `VITE_SENTRY_DSN`.
- [ ] UptimeRobot / Better Stack: monitor `https://<site>/api/health` and `https://<site>/`, alerts to your phone.
- [ ] GitHub secrets `BACKUP_DATABASE_URL` + `BACKUP_PASSPHRASE`; run "Database backup" once by hand and check it's green.
- [ ] GitHub repository variable `SITE_URL`: turns on the smoke test after every production deploy and the uptime fallback.
- [ ] Google Search Console: add the site, submit `https://<site>/sitemap.xml`.
- [ ] Paid Render instance for the backend before marketing starts (no 30-second wake-up for the first visitor).

## 7. Catalog

- [ ] At least 30–50 products live, each with:
  - [ ] real photos (not supplier watermarks)
  - [ ] correct MRP and price
  - [ ] stock
  - [ ] HSN code and GST rate (for invoices)
  - [ ] weight (for courier charges)
- [ ] Supplements: put net quantity, flavour, manufacturer, country of origin and **expiry/best-before** in each product's specs or description.
- [ ] Categories and brands tidy; featured products picked for the home page.
- [ ] Remove test products and test coupons.
- [ ] Staff accounts created with the right roles (Packer, Support…); no shared logins.

## 8. Real end-to-end test on the live site (on your phone)

Use your own details; refund yourself afterwards.

- [ ] Sign up with email, log out, log in. Log in with mobile OTP.
- [ ] Place a small **online-payment** order with a real card/UPI.
  - [ ] Confirmation email arrives (inbox, not spam) with the invoice PDF; GST on the invoice is correct.
  - [ ] WhatsApp confirmation arrives (if you ticked it).
- [ ] Place a **COD** order and confirm it from the COD link.
- [ ] In the dashboard:
  - [ ] Book the courier for one order, print the label, watch tracking update.
  - [ ] Cancel the other order.
- [ ] Refund the online order from the dashboard; check the money comes back.
- [ ] Request a return/exchange on a delivered order and process it.
- [ ] Apply a coupon at checkout.
- [ ] Leave an item in the cart for over an hour (logged in) and check the reminder email (between 9 am and 9 pm).
- [ ] Generate an AI fitness plan, then open it again from Profile.
- [ ] Share a product link on WhatsApp: the preview shows photo, name and price.
- [ ] Install the app from the menu ("Install the APZ app") on Android.

## 9. Soft launch

- [ ] 1–2 weeks with friends and family only; ask them to order and return something.
- [ ] Fix what they find, then start marketing.
- [ ] First weeks: check Sentry and the dashboard every day; reply to every support message within a day.
