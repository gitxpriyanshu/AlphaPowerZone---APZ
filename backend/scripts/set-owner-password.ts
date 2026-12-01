/**
 * Create the owner account or change its password.
 *
 * Usage (from backend/, with DATABASE_URL pointing at the database to change):
 *   OWNER_EMAIL=you@example.com OWNER_NEW_PASSWORD='a-long-unique-password' npx tsx scripts/set-owner-password.ts
 *
 * Also removes any other owner accounts listed in OWNER_REMOVE_EMAILS (comma-separated),
 * e.g. old default/demo admin accounts.
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import 'dotenv/config';

const prisma = new PrismaClient();

async function main() {
  const email = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.OWNER_NEW_PASSWORD;

  if (!email || !password) throw new Error('Set OWNER_EMAIL and OWNER_NEW_PASSWORD');
  if (password.length < 12) throw new Error('Use a password of at least 12 characters');

  const hash = await bcrypt.hash(password, 12);
  const owner = await prisma.owner.upsert({
    where: { email },
    update: { password: hash },
    create: { name: 'Store Owner', email, password: hash },
  });
  console.log(`Owner password set for ${owner.email}`);

  const toRemove = (process.env.OWNER_REMOVE_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e && e !== email);
  if (toRemove.length) {
    const res = await prisma.owner.deleteMany({ where: { email: { in: toRemove } } });
    console.log(`Removed ${res.count} other owner account(s)`);
  }

  const all = await prisma.owner.findMany({ select: { email: true } });
  console.log('Owner accounts now:', all.map((o) => o.email).join(', '));
}

main()
  .catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
