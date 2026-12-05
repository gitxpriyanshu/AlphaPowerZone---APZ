/**
 * Fill a LOCAL test database with a realistic catalog for load testing:
 * 20 categories (5 parents + 15 children), 40 brands, 600 products with 1-6 variants each,
 * 2,000 customers and 3,000 orders.
 *
 *   DATABASE_URL=postgresql://...@localhost:5432/apz_test npx tsx scripts/seed-load-test.ts
 *
 * Refuses to run against anything but localhost: it deletes all data first.
 */
const url = process.env.DATABASE_URL || '';
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  console.error('Refusing: DATABASE_URL must point at a local test database (it deletes all data).');
  process.exit(1);
}

const { PrismaClient } = await import('@prisma/client');
const prisma = new PrismaClient();

const pick = <T>(a: T[], i: number) => a[i % a.length];
const rnd = (n: number) => Math.floor(Math.random() * n);

const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
if (!tables.length) {
  console.error('No tables: create them first with `npx prisma db push --skip-generate` (DATABASE_URL and DIRECT_URL both local).');
  process.exit(1);
}
await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);

const parents = ['Supplements', 'Shoes', 'Men', 'Women', 'Accessories'];
const cats: { id: string; slug: string }[] = [];
for (const [i, name] of parents.entries()) {
  const p = await prisma.category.create({ data: { name, slug: name.toLowerCase() } });
  cats.push(p);
  for (let j = 0; j < 3; j++) {
    cats.push(await prisma.category.create({ data: { name: `${name} ${j + 1}`, slug: `${name.toLowerCase()}-${j + 1}`, parentId: p.id } }));
  }
  void i;
}
const brands = [];
for (let i = 0; i < 40; i++) brands.push(await prisma.brand.create({ data: { name: `Brand ${i}`, slug: `brand-${i}` } }));

const words = ['Whey', 'Creatine', 'Runner', 'Hoodie', 'Tee', 'Shorts', 'Slider', 'Shaker', 'Gainer', 'Omega', 'Track', 'Pro'];
const sizes = ['S', 'M', 'L', 'XL', '8', '9', '10'];
const flavors = ['Chocolate', 'Vanilla', 'Mango', 'Unflavoured'];
const slugs: string[] = [];
for (let i = 0; i < 600; i++) {
  const name = `${pick(words, i)} ${pick(words, i * 7 + 3)} ${i}`;
  const slug = `${name.toLowerCase().replace(/\s+/g, '-')}`;
  slugs.push(slug);
  const price = 299 + rnd(5000);
  const nVar = 1 + rnd(6);
  await prisma.product.create({
    data: {
      name, slug, description: `${name} description text for search`, price, comparePrice: price + 500,
      wholesalePrice: Math.round(price * 0.6), stock: 50, tags: [pick(words, i).toLowerCase()],
      images: [`https://res.cloudinary.com/demo/image/upload/p${i}.jpg`],
      categoryId: pick(cats, i).id, brandId: pick(brands, i).id,
      isFeatured: i % 25 === 0, avgRating: rnd(50) / 10, reviewCount: rnd(200), isActive: i % 30 !== 0,
      variants: {
        create: Array.from({ length: nVar }, (_, v) => ({
          size: nVar > 1 ? pick(sizes, v) : null,
          flavor: i % 3 === 0 ? pick(flavors, v) : null,
          optionKey: nVar > 1 ? `v:${v}` : '',
          price, wholesalePrice: Math.round(price * 0.6), stock: rnd(20), position: v,
        })),
      },
    },
  });
}

const users = [];
for (let i = 0; i < 2000; i++) users.push({ name: `Customer ${i}`, email: `load${i}@apz.test`, password: null });
await prisma.user.createMany({ data: users });
const userIds = (await prisma.user.findMany({ select: { id: true } })).map((u) => u.id);
const addr = await prisma.address.create({
  data: { userId: userIds[0], name: 'Load', phone: '9876543210', line1: '1 Load Street', city: 'Jaipur', state: 'Rajasthan', pincode: '302001' },
});
const products = await prisma.product.findMany({ select: { id: true, price: true, variants: { select: { id: true }, take: 1 } } });
for (let i = 0; i < 3000; i++) {
  const p = pick(products, i * 13);
  await prisma.order.create({
    data: {
      userId: pick(userIds, i), addressId: addr.id, subtotal: p.price, shipping: 0, total: p.price,
      paymentMethod: i % 2 ? 'COD' : 'RAZORPAY', paymentStatus: i % 2 ? 'PENDING' : 'PAID',
      status: pick(['CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED'] as const, i),
      createdAt: new Date(Date.now() - rnd(90) * 86_400_000),
      items: { create: [{ productId: p.id, variantId: p.variants[0]?.id, price: p.price, qty: 1 }] },
    },
  });
}
console.log(`Seeded ${cats.length} categories, ${brands.length} brands, ${products.length} products, ${userIds.length} customers, 3000 orders`);
await prisma.$disconnect();
