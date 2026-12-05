/**
 * Cloudinary can resize on the fly: we ask for the width the screen actually needs instead of
 * the full 1600px upload, in WebP/AVIF where the browser supports it. Other URLs pass through.
 */

const isCloudinary = (url?: string | null): url is string => !!url && url.includes('res.cloudinary.com/') && url.includes('/upload/');

/** Strip transformations already in the URL (e.g. f_auto,q_auto/ added at upload) and set ours. */
const withTransform = (url: string, t: string) => {
  const [head, tail] = url.split('/upload/');
  const rest = tail.replace(/^([a-z]{1,3}_[^/]+\/)+/, '');
  return `${head}/upload/${t}/${rest}`;
};

/** URL of the image at most `width` px wide. */
export const imgUrl = (url: string | null | undefined, width: number) =>
  isCloudinary(url) ? withTransform(url, `w_${width},c_limit,f_auto,q_auto`) : url || '';

/** srcset for responsive images (only for Cloudinary; other images have one size). */
export const imgSrcSet = (url: string | null | undefined, widths: number[]) =>
  isCloudinary(url) ? widths.map((w) => `${imgUrl(url, w)} ${w}w`).join(', ') : undefined;

/** 1200x630 JPEG for WhatsApp/Facebook/X share previews. */
export const shareImageUrl = (url: string | null | undefined, siteUrl: string) => {
  if (!url) return `${siteUrl}/og-image.jpg`;
  const abs = url.startsWith('http') ? url : `${siteUrl}${url.startsWith('/') ? '' : '/'}${url}`;
  return isCloudinary(abs) ? withTransform(abs, 'w_1200,h_630,c_pad,b_white,f_jpg,q_auto') : abs;
};
