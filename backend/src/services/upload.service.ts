import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Product/category photos are stored on Cloudinary (a CDN), not inside the database.
 * Cloudinary resizes to at most 1600px and serves WebP/AVIF automatically via f_auto,q_auto.
 */
export const isCloudinaryConfigured = () =>
  !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

let configured = false;
const ensureConfigured = () => {
  if (!isCloudinaryConfigured()) throw new ApiError(503, 'Image uploads are not configured (Cloudinary keys missing)');
  if (!configured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }
};

/** Optimised delivery URL: auto format (WebP/AVIF) and quality. */
const deliveryUrl = (r: UploadApiResponse) => r.secure_url.replace('/upload/', '/upload/f_auto,q_auto/');

/** Upload an image file (Buffer) or a data: URL. Returns the CDN URL. */
export const uploadImage = async (input: Buffer | string, folder = 'apz/products'): Promise<string> => {
  ensureConfigured();
  const options = {
    folder,
    resource_type: 'image' as const,
    transformation: [{ width: 1600, height: 1600, crop: 'limit' as const }],
  };
  const result: UploadApiResponse = await new Promise((resolve, reject) => {
    if (typeof input === 'string') {
      cloudinary.uploader.upload(input, options).then(resolve, reject);
    } else {
      cloudinary.uploader
        .upload_stream(options, (err, res) => (err || !res ? reject(err || new Error('Upload failed')) : resolve(res)))
        .end(input);
    }
  });
  return deliveryUrl(result);
};
