/**
 * One-time: move photos that were saved inside the database (data: URLs from the old
 * "upload" button) to Cloudinary, and store the CDN link instead. Safe to re-run.
 *
 *   npm run images:migrate            # dry run: only counts
 *   npm run images:migrate -- --apply # uploads and updates
 */
import prisma from '../src/config/database.js';
import { uploadImage } from '../src/services/upload.service.js';

const apply = process.argv.includes('--apply');
const isData = (s?: string | null) => !!s && s.startsWith('data:image/');

const moveList = async (images: string[], folder: string) => {
  const out: string[] = [];
  for (const img of images) out.push(isData(img) && apply ? await uploadImage(img, folder) : img);
  return out;
};

const main = async () => {
  let count = 0;

  const products = await prisma.product.findMany({ select: { id: true, name: true, images: true } });
  for (const p of products.filter((p) => p.images.some(isData))) {
    count += p.images.filter(isData).length;
    console.log(`${apply ? 'Moving' : 'Would move'} ${p.images.filter(isData).length} photo(s) of product "${p.name}"`);
    if (apply) await prisma.product.update({ where: { id: p.id }, data: { images: await moveList(p.images, 'apz/products') } });
  }

  const variants = await prisma.productVariant.findMany({ select: { id: true, images: true } });
  for (const v of variants.filter((v) => v.images.some(isData))) {
    count += v.images.filter(isData).length;
    if (apply) await prisma.productVariant.update({ where: { id: v.id }, data: { images: await moveList(v.images, 'apz/products') } });
  }

  const categories = await prisma.category.findMany({ select: { id: true, name: true, image: true } });
  for (const c of categories.filter((c) => isData(c.image))) {
    count += 1;
    console.log(`${apply ? 'Moving' : 'Would move'} photo of category "${c.name}"`);
    if (apply) await prisma.category.update({ where: { id: c.id }, data: { image: await uploadImage(c.image!, 'apz/categories') } });
  }

  console.log(`${count} photo(s) ${apply ? 'moved to Cloudinary' : 'stored in the database. Run with --apply to move them'}.`);
};

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
