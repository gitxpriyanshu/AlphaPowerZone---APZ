import { Router } from 'express';
import * as productController from '../controllers/product.controller.js';
import { verifyOwnerJWT, optionalOwner } from '../middlewares/ownerAuth.middleware.js';

const router = Router();

router.get('/', optionalOwner, productController.getProducts);
router.get('/categories', productController.getCategories);
router.get('/:slug', optionalOwner, productController.getProductBySlug);
router.post('/', verifyOwnerJWT, productController.createProduct);
router.put('/reassign-products', verifyOwnerJWT, productController.reassignProducts);
router.put('/:id', verifyOwnerJWT, productController.updateProduct);
router.post('/categories', verifyOwnerJWT, productController.createCategory);
router.put('/categories/:id', verifyOwnerJWT, productController.updateCategory);
router.delete('/categories/:id', verifyOwnerJWT, productController.deleteCategory);

export default router;

