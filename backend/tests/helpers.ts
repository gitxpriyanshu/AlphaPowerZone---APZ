/**
 * Shared setup for the API tests (node:test).
 *
 * Safety first: the tests wipe the database they run against, so they refuse to start unless
 * DATABASE_URL (from the shell or CI, never from .env) points at a local test database.
 * Every outside service (email, WhatsApp, payments, courier, AI, Sentry, Redis) is switched off,
 * so a test run can never message a customer or charge anyone.
 */
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import bcrypt from 'bcrypt';

const dbUrl = process.env.DATABASE_URL || '';
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1|postgres)(:\d+)?\//.test(dbUrl)) {
  throw new Error(
    'Tests need DATABASE_URL pointing at a local test database (localhost/127.0.0.1), set in the shell. ' +
      'They delete all data, so they never run against a hosted database.'
  );
}

const OFF = [
  'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'OWNER_NOTIFY_EMAIL',
  'MSG91_AUTHKEY', 'MSG91_WA_NUMBER', 'MSG91_OTP_TEMPLATE_ID',
  'SHIPROCKET_EMAIL', 'SHIPROCKET_PASSWORD', 'SHIPROCKET_WEBHOOK_TOKEN',
  'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET',
  'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'PYTHON_AI_SERVICE_URL', 'AI_SERVICE_API_KEY',
  'SENTRY_DSN', 'REDIS_URL', 'COD_MAX_ORDER_VALUE', 'CART_REMINDER_COUPON',
];
// An empty value wins over backend/.env (dotenv never overrides) and counts as "not set".
for (const k of OFF) process.env[k] = '';
process.env.NODE_ENV = 'test';
process.env.DIRECT_URL = dbUrl;
process.env.JWT_SECRET ||= 'test-secret-that-is-at-least-32-characters-long';
process.env.CORS_ORIGIN ||= 'http://localhost:5173';
process.env.SITE_URL ||= 'http://localhost:5173';
process.env.OWNER_SECRET_KEY = 'test-owner-passkey';
process.env.CART_REMINDERS_ENABLED = 'false';

const { app } = await import('../app.js');
export const { default: prisma } = await import('../src/config/database.js');

let server: Server;
export let base = '';

export const start = async () => {
  await resetDb();
  server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

export const stop = async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await prisma.$disconnect();
};

/** Empty every table (keeps the schema). */
export const resetDb = async () => {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length) {
    await prisma.$executeRawUnsafe(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
};

type Res = { status: number; body: any; headers: Headers; text: string };

export const api = async (
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<Res> => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...opts.headers,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, body, headers: res.headers, text };
};

let n = 0;
/** Register a customer through the API and return their token and id. */
export const customer = async (name = 'Test Customer') => {
  const email = `customer${++n}-${Date.now()}@apz.test`;
  const res = await api('POST', '/api/v1/auth/register', { body: { name, email, password: 'Passw0rd!long' } });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return { token: res.body.data.token as string, id: res.body.data.user.id as string, email };
};

/** Create a staff account directly and sign in through the API. */
export const staff = async (role: 'OWNER' | 'MANAGER' | 'PACKER' | 'SUPPORT') => {
  const email = `${role.toLowerCase()}${++n}@apz.test`;
  const password = 'Staff-Passw0rd!';
  await prisma.owner.create({ data: { name: role, email, role, password: await bcrypt.hash(password, 4) } });
  const res = await api('POST', '/api/v1/owners/signin', {
    body: { email, password, ...(role === 'OWNER' ? { secretKey: 'test-owner-passkey' } : {}) },
  });
  if (res.status !== 200) throw new Error(`staff sign-in failed: ${res.status} ${res.text}`);
  return { token: res.body.data.token as string, email };
};

/** A small catalog: a single-variant supplement, a shoe in two sizes, and a hidden product. */
export const seedCatalog = async () => {
  const category = await prisma.category.create({ data: { name: 'Supplements', slug: 'supplements' } });
  const whey = await prisma.product.create({
    data: {
      name: 'Whey Protein 1kg', slug: 'whey-protein-1kg', description: 'Whey protein for muscle recovery',
      price: 1999, comparePrice: 2999, wholesalePrice: 1200, stock: 5, categoryId: category.id, tags: ['whey', 'protein'],
      images: ['https://res.cloudinary.com/demo/image/upload/whey.jpg'],
      variants: { create: [{ price: 1999, comparePrice: 2999, wholesalePrice: 1200, stock: 5, sku: 'WHEY-1KG' }] },
    },
    include: { variants: true },
  });
  const shoe = await prisma.product.create({
    data: {
      name: 'Running Shoe', slug: 'running-shoe', description: 'Light running shoe',
      price: 2499, wholesalePrice: 1500, stock: 3, tags: ['shoes'], images: [],
      variants: {
        create: [
          { size: '8', optionKey: 'size:8', price: 2499, wholesalePrice: 1500, stock: 2, sku: 'SHOE-8', position: 0 },
          { size: '9', optionKey: 'size:9', price: 2599, wholesalePrice: 1500, stock: 1, sku: 'SHOE-9', position: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { position: 'asc' } } },
  });
  const hidden = await prisma.product.create({
    data: {
      name: 'Old Stock', slug: 'old-stock', description: 'Discontinued', price: 99, stock: 10, isActive: false, tags: [], images: [],
      variants: { create: [{ price: 99, stock: 10 }] },
    },
  });
  return { category, whey, shoe, hidden };
};

export const address = async (token: string, pincode = '302001') => {
  const res = await api('POST', '/api/v1/addresses', {
    token,
    body: { name: 'Test Customer', phone: '9876543210', line1: '12 Test Street', city: 'Jaipur', state: 'Rajasthan', pincode },
  });
  if (res.status !== 201) throw new Error(`address failed: ${res.status} ${res.text}`);
  return res.body.data.id as string;
};
