import { z } from 'zod';

export const createAddressSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Enter the full name').max(80),
    phone: z.string().trim().regex(/^[6-9][0-9]{9}$/, 'Enter a valid 10-digit mobile number'),
    line1: z.string().trim().min(5, 'Enter the house number and street').max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2, 'Enter the city').max(80),
    state: z.string().trim().min(2, 'Enter the state').max(80),
    pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6-digit PIN code'),
    isDefault: z.boolean().optional(),
  }),
});
