import { Router } from 'express';
import * as c from '../controllers/combo.controller.js';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { clearPublicCacheOnWrite } from '../middlewares/publicCache.middleware.js';

const router = Router();

// Shoppers: savings for the cart they have (no login needed; checkout prices it again).
router.post('/check', c.checkCombos);

// Owner. Product pages are cached for a few seconds; a combo change clears that.
router.use(clearPublicCacheOnWrite);
router.get('/', ...adminWith('catalog'), c.listCombos);
router.get('/ideas', ...adminWith('catalog'), c.comboIdeas);
router.post('/', ...adminWith('catalog'), c.createCombo);
router.put('/:id', ...adminWith('catalog'), c.updateCombo);
router.patch('/:id', ...adminWith('catalog'), c.setComboActive);
router.delete('/:id', ...adminWith('catalog'), c.deleteCombo);

export default router;
