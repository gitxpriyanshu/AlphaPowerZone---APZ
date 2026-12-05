import Razorpay from 'razorpay';
import { env } from './env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Razorpay client, created on first use. Without keys the server still starts (COD, the shop
 * and the dashboard keep working); only online payment answers "not available".
 */
let client: Razorpay | null = null;

const getRazorpay = (): Razorpay => {
  if (!client) {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      throw new ApiError(503, 'Online payment is not available right now. Please choose Cash on Delivery.');
    }
    client = new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
  }
  return client;
};

const razorpay = new Proxy({} as Razorpay, {
  get: (_target, prop) => (getRazorpay() as any)[prop],
});

export default razorpay;
