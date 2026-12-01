import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding database...');

  // Create Owner only when credentials are provided via env (never a default password).
  const ownerEmail = process.env.SEED_OWNER_EMAIL;
  const ownerPassword = process.env.SEED_OWNER_PASSWORD;
  if (ownerEmail && ownerPassword && ownerPassword.length >= 12) {
    const hashedOwnerPassword = await bcrypt.hash(ownerPassword, 10);
    const owner = await prisma.owner.upsert({
      where: { email: ownerEmail },
      update: {},
      create: { name: 'Store Owner', email: ownerEmail, password: hashedOwnerPassword },
    });
    console.log('✅ Owner created:', owner.email);
  } else {
    console.log('ℹ️  Skipping owner: set SEED_OWNER_EMAIL and SEED_OWNER_PASSWORD (12+ chars) to create one.');
  }

  // Category tree: top level -> sub-categories (two levels).
  const tree: Record<string, string[]> = {
    Supplements: ['Protein', 'Creatine', 'Vitamins & Fish Oil'],
    Footwear: ['Sports Shoes', 'Formal Shoes', 'Slippers & Sliders'],
    Clothing: ['Sportswear', 'Winterwear', 'T-Shirts'],
    'Gym Equipment': [],
  };
  const slug = (n: string) => n.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const cat: Record<string, string> = {};
  for (const [parentName, children] of Object.entries(tree)) {
    const parent = await prisma.category.upsert({
      where: { name: parentName },
      update: {},
      create: { name: parentName, slug: slug(parentName) },
    });
    cat[parentName] = parent.id;
    for (const child of children) {
      const c = await prisma.category.upsert({
        where: { name: child },
        update: { parentId: parent.id },
        create: { name: child, slug: slug(child), parentId: parent.id },
      });
      cat[child] = c.id;
    }
  }
  console.log('✅ Categories created');

  // Demo brands (replace with the real brands you stock from the owner dashboard).
  const brand: Record<string, string> = {};
  for (const name of ['Demo Nutrition', 'Demo Footwear', 'Demo Apparel', 'Demo Fitness']) {
    const b = await prisma.brand.upsert({ where: { name }, update: {}, create: { name, slug: slug(name) } });
    brand[name] = b.id;
  }
  console.log('✅ Brands created');

  type V = { size?: string; color?: string; flavor?: string; weight?: string; price: number; mrp: number; cost: number; stock: number; sku: string };
  const optionKey = (v: V) =>
    (['size', 'color', 'flavor', 'weight'] as const)
      .filter((f) => v[f])
      .map((f) => `${f}=${String(v[f]).toLowerCase()}`)
      .join('|');

  const products: {
    name: string; description: string; category: string; brand: string;
    audience?: 'MEN' | 'WOMEN' | 'BOYS' | 'GIRLS' | 'UNISEX'; images: string[]; featured?: boolean;
    specs?: Record<string, string>; variants: V[];
  }[] = [
    {
      name: 'Whey Isolate Protein',
      description: 'Sample product. Whey isolate with 25g protein per serving.',
      category: 'Protein', brand: 'Demo Nutrition', featured: true,
      images: ['https://images.unsplash.com/photo-1593095948071-474c5cc2989d?q=80&w=1000'],
      specs: { 'Net Quantity': 'See selected weight', 'Country of Origin': 'India', 'Veg / Non-Veg': 'Veg', 'FSSAI Lic. No.': 'Add before launch' },
      variants: [
        { flavor: 'Chocolate', weight: '1kg', price: 2199, mrp: 2999, cost: 1650, stock: 25, sku: 'DN-WHEY-CH-1K' },
        { flavor: 'Chocolate', weight: '2kg', price: 3999, mrp: 5499, cost: 3000, stock: 15, sku: 'DN-WHEY-CH-2K' },
        { flavor: 'Vanilla', weight: '1kg', price: 2199, mrp: 2999, cost: 1650, stock: 10, sku: 'DN-WHEY-VA-1K' },
        { flavor: 'Vanilla', weight: '2kg', price: 3999, mrp: 5499, cost: 3000, stock: 0, sku: 'DN-WHEY-VA-2K' },
      ],
    },
    {
      name: 'Creatine Monohydrate',
      description: 'Sample product. Unflavoured micronised creatine, 3g per serving.',
      category: 'Creatine', brand: 'Demo Nutrition',
      images: ['https://images.unsplash.com/photo-1579722821273-0f6c7d44362f?q=80&w=1000'],
      specs: { 'Net Quantity': '250 g', 'Country of Origin': 'India' },
      variants: [{ price: 799, mrp: 1199, cost: 520, stock: 40, sku: 'DN-CREA-250' }],
    },
    {
      name: 'Velocity Running Shoes',
      description: 'Sample product. Lightweight running shoes with cushioned sole.',
      category: 'Sports Shoes', brand: 'Demo Footwear', audience: 'MEN', featured: true,
      images: ['https://images.unsplash.com/photo-1542291026-7eec264c27ff?q=80&w=1000'],
      specs: { Material: 'Mesh upper, EVA sole', 'Country of Origin': 'India' },
      variants: ['7', '8', '9', '10'].flatMap((size) =>
        ['Black', 'White'].map((color) => ({
          size, color, price: 2499, mrp: 3999, cost: 1400, stock: size === '10' && color === 'White' ? 0 : 6,
          sku: `DF-VEL-${color[0]}-${size}`,
        }))
      ),
    },
    {
      name: 'Everyday Sliders',
      description: 'Sample product. Soft-footbed sliders for daily wear.',
      category: 'Slippers & Sliders', brand: 'Demo Footwear', audience: 'WOMEN',
      images: ['https://images.unsplash.com/photo-1603487742131-4160ec999306?q=80&w=1000'],
      variants: ['4', '5', '6', '7'].map((size) => ({ size, color: 'Pink', price: 599, mrp: 999, cost: 300, stock: 10, sku: `DF-SLD-P-${size}` })),
    },
    {
      name: 'Performance Hoodie',
      description: 'Sample product. Fleece-lined training hoodie.',
      category: 'Winterwear', brand: 'Demo Apparel', audience: 'UNISEX',
      images: ['https://images.unsplash.com/photo-1556821840-3a63f95609a7?q=80&w=1000'],
      variants: ['S', 'M', 'L', 'XL'].map((size) => ({ size, color: 'Grey', price: 1499, mrp: 2499, cost: 800, stock: 8, sku: `DA-HOOD-G-${size}` })),
    },
    {
      name: 'Kids Sports Tee',
      description: 'Sample product. Breathable tee for active kids.',
      category: 'T-Shirts', brand: 'Demo Apparel', audience: 'BOYS',
      images: ['https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?q=80&w=1000'],
      variants: ['6-7Y', '8-9Y', '10-11Y'].map((size) => ({ size, color: 'Blue', price: 449, mrp: 699, cost: 220, stock: 12, sku: `DA-KTEE-B-${size}` })),
    },
    {
      name: 'Adjustable Dumbbells (Pair)',
      description: 'Sample product. Two 24kg adjustable dumbbells.',
      category: 'Gym Equipment', brand: 'Demo Fitness',
      images: ['https://images.unsplash.com/photo-1583454110551-21f2fa2afe61?q=80&w=1000'],
      variants: [{ price: 14999, mrp: 19999, cost: 11000, stock: 5, sku: 'DFT-DB-24' }],
    },
  ];

  for (const p of products) {
    const cheapest = p.variants.reduce((a, b) => (b.price < a.price ? b : a));
    const exists = await prisma.product.findUnique({ where: { slug: slug(p.name) } });
    if (exists) continue;
    await prisma.product.create({
      data: {
        name: p.name,
        slug: slug(p.name),
        description: p.description,
        categoryId: cat[p.category],
        brandId: brand[p.brand],
        audience: p.audience,
        specs: p.specs,
        images: p.images,
        isFeatured: !!p.featured,
        price: cheapest.price,
        comparePrice: cheapest.mrp,
        discount: Math.round((1 - cheapest.price / cheapest.mrp) * 100),
        wholesalePrice: cheapest.cost,
        stock: p.variants.reduce((n, v) => n + v.stock, 0),
        variants: {
          create: p.variants.map((v, position) => ({
            size: v.size, color: v.color, flavor: v.flavor, weight: v.weight,
            optionKey: optionKey(v),
            price: v.price, comparePrice: v.mrp, wholesalePrice: v.cost, stock: v.stock, sku: v.sku, position,
          })),
        },
      },
    });
  }

  console.log('✅ Seed data inserted successfully');
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
