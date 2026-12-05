import { Router } from 'express';
import { renderPage, sitemap } from '../controllers/seo.controller.js';

const router = Router();
router.get('/render', renderPage);
router.get('/sitemap.xml', sitemap);
export default router;
