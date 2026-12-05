import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';

type AddressInput = {
  name: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  pincode: string;
  isDefault?: boolean;
};

const fields = (d: AddressInput) => ({
  name: d.name.trim(),
  phone: d.phone,
  line1: d.line1.trim(),
  line2: d.line2?.trim() || null,
  city: d.city.trim(),
  state: d.state.trim(),
  pincode: d.pincode,
});

const findOwn = async (userId: string, addressId: string) => {
  const address = await prisma.address.findUnique({ where: { id: addressId }, include: { _count: { select: { orders: true } } } });
  if (!address || address.userId !== userId || address.archivedAt) throw new ApiError(404, 'Address not found');
  return address;
};

/** If the default address goes away, the newest remaining one becomes the default. */
const ensureDefault = async (tx: Prisma.TransactionClient, userId: string) => {
  const hasDefault = await tx.address.count({ where: { userId, archivedAt: null, isDefault: true } });
  if (hasDefault) return;
  const next = await tx.address.findFirst({ where: { userId, archivedAt: null }, orderBy: { id: 'desc' } });
  if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
};

const MAX_ADDRESSES = 30;

export const addressService = {
  /** The address book (default first). */
  list: async (userId: string) => {
    return prisma.address.findMany({
      where: { userId, archivedAt: null },
      orderBy: [{ isDefault: 'desc' }, { id: 'desc' }],
      take: MAX_ADDRESSES,
    });
  },

  /** Add an address. The first one is the default. */
  create: async (userId: string, data: AddressInput) => {
    return prisma.$transaction(async (tx) => {
      const count = await tx.address.count({ where: { userId, archivedAt: null } });
      if (count >= MAX_ADDRESSES) throw new ApiError(400, `You can save up to ${MAX_ADDRESSES} addresses. Delete one first.`);
      const isDefault = !!data.isDefault || count === 0;
      if (isDefault) await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
      return tx.address.create({ data: { userId, ...fields(data), isDefault } });
    });
  },

  /**
   * Edit an address. If orders were already shipped to it, the old one is kept (hidden) for those
   * orders and the edit is saved as a new address, so past orders and invoices don't change.
   */
  update: async (userId: string, addressId: string, data: AddressInput) => {
    const address = await findOwn(userId, addressId);
    return prisma.$transaction(async (tx) => {
      const isDefault = data.isDefault ?? address.isDefault;
      if (isDefault) await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
      if (address._count.orders > 0) {
        await tx.address.update({ where: { id: addressId }, data: { archivedAt: new Date(), isDefault: false } });
        return tx.address.create({ data: { userId, ...fields(data), isDefault } });
      }
      return tx.address.update({ where: { id: addressId }, data: { ...fields(data), isDefault } });
    });
  },

  /** Delete an address (hidden instead if past orders were shipped to it). */
  delete: async (userId: string, addressId: string) => {
    const address = await findOwn(userId, addressId);
    await prisma.$transaction(async (tx) => {
      if (address._count.orders > 0) {
        await tx.address.update({ where: { id: addressId }, data: { archivedAt: new Date(), isDefault: false } });
      } else {
        await tx.address.delete({ where: { id: addressId } });
      }
      if (address.isDefault) await ensureDefault(tx, userId);
    });
  },

  /** Make this the default address. */
  setDefault: async (userId: string, addressId: string) => {
    await findOwn(userId, addressId);
    await prisma.$transaction([
      prisma.address.updateMany({ where: { userId }, data: { isDefault: false } }),
      prisma.address.update({ where: { id: addressId }, data: { isDefault: true } }),
    ]);
  },
};
