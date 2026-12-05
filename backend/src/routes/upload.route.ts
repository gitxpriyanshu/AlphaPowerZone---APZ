import { Router, Request, Response } from 'express';
import multer from 'multer';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { userRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { uploadImage } from '../services/upload.service.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|avif|gif)$/.test(file.mimetype)) cb(null, true);
    else cb(new ApiError(400, 'Only JPG, PNG, WebP, AVIF or GIF images can be uploaded'));
  },
});

/** POST /uploads/image (owner) — multipart field "image"; optional field "folder": products | categories | brands */
router.post(
  '/image',
  ...adminWith('catalog'),
  (req: Request, res: Response, next) =>
    upload.single('image')(req, res, (err: any) => {
      if (err?.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'Image must be 5 MB or smaller'));
      next(err);
    }),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw new ApiError(400, 'No image received');
    const folder = ['products', 'categories', 'brands'].includes(String(req.body?.folder)) ? req.body.folder : 'products';
    const url = await uploadImage(req.file.buffer, `apz/${folder}`);
    return res.status(201).json(new ApiResponse(201, { url }, 'Image uploaded'));
  })
);

/** POST /uploads/return-photo (customer) — photos of a damaged/wrong item for a return request. */
router.post(
  '/return-photo',
  verifyJWT,
  userRateLimiter,
  (req: Request, res: Response, next) =>
    upload.single('image')(req, res, (err: any) => {
      if (err?.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'Image must be 5 MB or smaller'));
      next(err);
    }),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw new ApiError(400, 'No image received');
    const url = await uploadImage(req.file.buffer, 'apz/returns');
    return res.status(201).json(new ApiResponse(201, { url }, 'Photo uploaded'));
  })
);

export default router;
