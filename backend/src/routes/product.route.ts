import { Router } from 'express';
import * as productController from '../controllers/product.controller.js';
import { adminWith, optionalOwner } from '../middlewares/ownerAuth.middleware.js';
import { publicCache, clearPublicCacheOnWrite } from '../middlewares/publicCache.middleware.js';
import { getStockAlertReport } from '../controllers/stockAlert.controller.js';
import { getProductCards, getTogether } from '../controllers/combo.controller.js';

const router = Router();

// Shopper catalog reads are cached for a few seconds; any successful catalog change clears it.
router.use(clearPublicCacheOnWrite);

router.get('/', optionalOwner, publicCache, productController.getProducts);
router.get('/suggest', publicCache, productController.suggestProducts);
router.get('/cards', publicCache, getProductCards);
router.get('/categories', publicCache, productController.getCategories);
router.get('/facets', publicCache, productController.getFacets);
router.get('/brands', optionalOwner, publicCache, productController.getBrands);
router.post('/brands', ...adminWith('catalog'), productController.createBrand);
router.put('/brands/:id', ...adminWith('catalog'), productController.updateBrand);
router.delete('/brands/:id', ...adminWith('catalog'), productController.deleteBrand);
// Expiry watch and bulk CSV (static paths must come before /:slug).
router.get('/expiry-report', ...adminWith('catalog'), productController.getExpiryReport);
router.get('/stock-alerts', ...adminWith('catalog'), getStockAlertReport);
router.get('/export.csv', ...adminWith('catalog'), productController.exportProductsCsv);
router.post('/import', ...adminWith('catalog'), productController.importProductsCsv);
router.get('/:slug', optionalOwner, publicCache, productController.getProductBySlug);
router.get('/:id/together', publicCache, getTogether);
router.post('/', ...adminWith('catalog'), productController.createProduct);
router.put('/reassign-products', ...adminWith('catalog'), productController.reassignProducts);
router.put('/:id', ...adminWith('catalog'), productController.updateProduct);
router.post('/categories', ...adminWith('catalog'), productController.createCategory);
router.put('/categories/:id', ...adminWith('catalog'), productController.updateCategory);
router.delete('/categories/:id', ...adminWith('catalog'), productController.deleteCategory);

export default router;

