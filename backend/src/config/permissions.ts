import type { StaffRole } from '@prisma/client';

/**
 * What each admin role may do. Routes ask for a permission with requirePermission().
 * Change the lists here to change a role everywhere.
 */
export const PERMISSIONS = [
  'catalog', // products, categories, brands, photos
  'costs', // see buying (wholesale) prices and profit
  'orders', // view orders, change status
  'shipping', // book/cancel courier, labels, tracking
  'returns', // handle return/exchange requests
  'refunds', // send money back
  'coupons', // create/edit coupons, reward points and invite settings
  'customers', // customer list
  'reports', // sales overview and charts
  'staff', // manage staff and read the activity log
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<StaffRole, Permission[]> = {
  OWNER: [...PERMISSIONS],
  MANAGER: ['catalog', 'costs', 'orders', 'shipping', 'returns', 'coupons', 'customers', 'reports'],
  PACKER: ['orders', 'shipping', 'returns'],
  SUPPORT: ['orders', 'returns', 'customers'],
};

export const ROLE_LABELS: Record<StaffRole, string> = {
  OWNER: 'Owner',
  MANAGER: 'Manager',
  PACKER: 'Packer',
  SUPPORT: 'Support',
};

export const can = (role: StaffRole | undefined | null, perm: Permission) => !!role && ROLE_PERMISSIONS[role].includes(perm);
