import { Router } from 'express';
import * as productController from '../controllers/product.controller.js';
import { adminWith, optionalOwner } from '../middlewares/ownerAuth.middleware.js';

const router = Router();

router.get('/', optionalOwner, productController.getProducts);
router.get('/categories', productController.getCategories);
router.get('/facets', productController.getFacets);
router.get('/brands', optionalOwner, productController.getBrands);
router.post('/brands', ...adminWith('catalog'), productController.createBrand);
router.put('/brands/:id', ...adminWith('catalog'), productController.updateBrand);
router.delete('/brands/:id', ...adminWith('catalog'), productController.deleteBrand);
router.get('/:slug', optionalOwner, productController.getProductBySlug);
router.post('/', ...adminWith('catalog'), productController.createProduct);
router.put('/reassign-products', ...adminWith('catalog'), productController.reassignProducts);
router.put('/:id', ...adminWith('catalog'), productController.updateProduct);
router.post('/categories', ...adminWith('catalog'), productController.createCategory);
router.put('/categories/:id', ...adminWith('catalog'), productController.updateCategory);
router.delete('/categories/:id', ...adminWith('catalog'), productController.deleteCategory);

export default router;

