# Running APZ in production

How to know when something breaks, how to get data back, and how to check the shop can take traffic.
Everything here is optional to switch on: the shop runs without any of it, but each piece makes a bad
day shorter.

## 1. Health checks

| URL | What it tells you | Use it for |
|---|---|---|
| `GET /api/health/live` | The backend process is running (no database check) | Render's health check (already set in `render.yaml`) |
| `GET /api/health` | Database reachable (and Redis, if used). `200` healthy, `503` database down | Uptime monitors |

Both work on the Render URL and through the shop's own domain (`https://<site>/api/health`).

## 2. Error alerts (Sentry)

When something breaks for a customer (a 500 error, a crash, the cart reminder job failing), Sentry emails you
with the page, the time and the code line, instead of you finding out from a customer.

1. Create a free account at sentry.io → create two projects: **Node.js** (backend) and **React** (shop).
2. Render → backend service → Environment: add `SENTRY_DSN` = the Node.js project's DSN.
3. Vercel → frontend project → Settings → Environment Variables: add `VITE_SENTRY_DSN` = the React project's DSN
   (Production), then redeploy.
4. Optional: `SENTRY_ENVIRONMENT` / `VITE_SENTRY_ENVIRONMENT` (e.g. `staging`) to tell environments apart.

Privacy: no passwords, request bodies, cookies, login tokens, IP addresses, emails or URL query strings are sent.
Only the customer's internal id is attached to backend errors.

## 3. Uptime alerts

**Recommended:** a free monitor at UptimeRobot or Better Stack:
- Monitor 1: `https://<site>/api/health`, every 5 minutes, alert when not `200`.
- Monitor 2: `https://<site>/`, every 5 minutes.
- Add your phone (email, SMS or app push) as the alert contact.

**Fallback with no signup:** `.github/workflows/uptime.yml` checks both every 30 minutes and GitHub emails you when it
fails. Turn it on by adding a repository **variable** `SITE_URL` (GitHub → Settings → Secrets and variables →
Actions → Variables), e.g. `https://alpha-power-zone-apz.vercel.app`. GitHub may start scheduled runs late,
so treat this as a backup to a real monitor.

> On Render's **free** plan the backend sleeps after 15 minutes without traffic and takes up to a minute to wake.
> The checks retry to allow for that, but customers feel it too, so see section 6.

## 4. Backups

Neon keeps a short restore history by itself (depends on your Neon plan). On top of that,
`.github/workflows/backup.yml` makes a **nightly encrypted copy** (03:00 IST). It restores each copy into a
throwaway database to prove it works, then keeps it for 30 days.

Turn it on with two repository **secrets** (GitHub → Settings → Secrets and variables → Actions → Secrets):
- `BACKUP_DATABASE_URL`: Neon **direct** connection string (Neon dashboard → Connect → turn *off* "Connection
  pooling"). Best practice: a separate read-only Neon role.
- `BACKUP_PASSPHRASE`: a long random passphrase. **Save it in your password manager**: without it the
  backups can't be opened.

Run it once by hand (Actions → Database backup → Run workflow) and check it goes green.

GitHub pauses scheduled workflows after 60 days without commits to the repository; re-enable it from the
Actions tab if that happens.

### Restoring a backup

1. GitHub → Actions → Database backup → pick a run → download the `apz-db-YYYY-MM-DD` artifact (a zip).
2. Unzip and decrypt (asks for the passphrase):
   ```bash
   gpg --decrypt apz-db-YYYY-MM-DD.dump.gpg > apz.dump
   ```
3. **Restore into a new Neon branch first**, never straight over the live database. Neon → Branches → New
   branch, then copy its direct connection string:
   ```bash
   pg_restore --no-owner --no-privileges --clean --if-exists -d "<new-branch-connection-string>" apz.dump
   ```
4. Check the data on that branch. If it is right, point Render's `DATABASE_URL` / `DIRECT_URL` at it (or ask
   for help to copy specific rows back).

## 5. Rate limits with Redis (only when you run more than one backend)

Login, OTP, checkout and AI limits are counted in memory by default, which is right for one server. With two or
more backend instances (or to keep counts across deploys), add a Redis URL as `REDIS_URL` on Render (Upstash free
tier or Render Key Value both work; use the `rediss://` TLS URL). If Redis goes down, limits fall back to memory
automatically and `/api/health` shows `"redis":"DOWN"`. Nothing breaks for customers.

## 6. Hosting: what to pay for first

| Upgrade | Why |
|---|---|
| Render backend: a paid instance (Starter or above) | No sleeping: the first visitor after a quiet spell no longer waits up to a minute, and the cart reminder job runs on time |
| Render AI service: paid, or keep free | The AI plan is not on the checkout path; it can stay free if a slow first plan is acceptable |
| Neon: a paid plan | Longer point-in-time restore and more compute when traffic grows |

Check current prices on each provider's pricing page before upgrading.

## 7. Load testing

Measured on a laptop against a local copy with 600 products, 2,000 customers and 3,000 orders (shopper browsing
mix: home, category, filters, search, product page):

| | Before Phase 3c | After (20 s catalog cache) |
|---|---|---|
| 50 shoppers at once | 622 req/s, p95 144 ms | 3,909 req/s, p95 19 ms |
| 200 shoppers at once | – | 3,824 req/s, p95 76 ms, 0 errors |

Memory: about 140 MB idle, peaks near 390 MB under the 200-shopper test and settles back. That fits a 512 MB
instance. A Render instance has much less CPU than a laptop, so expect lower numbers there.

To repeat it (local database only; both scripts refuse anything else):
```bash
cd backend
export DATABASE_URL=postgresql://postgres:<pw>@localhost:5432/apz_test
export DIRECT_URL=$DATABASE_URL   # always set both: Prisma otherwise reads DIRECT_URL (Neon!) from backend/.env
npx prisma db push --skip-generate
npx tsx scripts/seed-load-test.ts
# start the backend against the same database with NODE_ENV=production, then:
npx tsx scripts/load-test.ts --users 50 --seconds 30
```
Never load-test the live site: real customers would feel it.

## 8. Tests and CI

`.github/workflows/ci.yml` runs on every pull request:
- Backend: type check, then API tests against a throwaway Postgres. The tests cover login and its limits,
  catalog privacy, checkout pricing, coupons, stock races, the server cart, unsubscribe links, staff
  permissions and error handling.
- Frontend: type check and production build.
- AI service: syntax check.

A red check means "don't merge yet". To run the backend tests on your machine (they wipe the database they use,
so they refuse anything but localhost):
```bash
cd backend
export DATABASE_URL=postgresql://postgres:<pw>@localhost:5432/apz_test
export DIRECT_URL=$DATABASE_URL   # always set both: Prisma otherwise reads DIRECT_URL (Neon!) from backend/.env
npx prisma db push --skip-generate
npm test
```

## 9. When the site is down: checklist

1. Open `https://<site>/api/health`:
   - `dbStatus: DOWN`: check the Neon dashboard (compute suspended, out of quota?).
   - No answer: check the Render dashboard → Logs / Events (crash, failed deploy, out of memory?).
2. Shop page blank but the API is fine: Vercel → Deployments: roll back to the last good deployment.
3. A bad backend deploy: Render → Events → roll back to the previous deploy.
4. Look in Sentry for the first error around the time it started.

## 10. Monthly GST filing

Dashboard → **GST Report** (staff with the "reports" permission). Pick the month (it opens on last month).

- The numbers are worked out the same way as the invoice PDFs, so they always match what customers received.
- **Cancelled invoices**: orders cancelled, returned to origin (RTO) or refunded without being delivered are left out of sales and counted as cancelled in "Documents issued".
- **Returns**: refunds processed in the month on delivered orders reduce that month's figures (B2CS and HSN are net of returns).
- **B2CL**: inter-state invoices above ₹1,00,000 are listed one by one, as GSTR-1 needs.
- Before filing, set `SELLER_GSTIN` and `SELLER_STATE` on Render, and give every product a GST rate and HSN code. The report warns you when something is missing.
- Download the five CSV files (Sales register, Returns, B2CS, B2CL, HSN summary) and send them to your CA. B2CS, B2CL and HSN use the GST offline tool's column names.
- Download and keep the files when you file: a past month can change if one of its orders is cancelled later.
- This covers sales on your own website to unregistered customers (B2C). Purchases (input tax credit) are not in it: your CA takes those from GSTR-2B.
