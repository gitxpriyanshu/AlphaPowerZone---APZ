import { Router } from 'express';
import * as c from '../controllers/sizeChart.controller.js';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { clearPublicCacheOnWrite } from '../middlewares/publicCache.middleware.js';

const router = Router();

// Product pages are cached for a few seconds; a chart change clears that.
router.use(clearPublicCacheOnWrite);
router.get('/', ...adminWith('catalog'), c.listSizeCharts);
router.post('/', ...adminWith('catalog'), c.createSizeChart);
router.put('/:id', ...adminWith('catalog'), c.updateSizeChart);
router.delete('/:id', ...adminWith('catalog'), c.deleteSizeChart);

export default router;
