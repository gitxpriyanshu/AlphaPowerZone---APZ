/**
 * Remove business-confidential fields (our buying price) before sending data to customers.
 */
export const stripProductCost = <T extends Record<string, any> | null | undefined>(product: T): T => {
  if (!product) return product;
  const { wholesalePrice: _cost, ...rest } = product as any;
  if (Array.isArray(rest.variants)) {
    rest.variants = rest.variants.map(({ wholesalePrice: _vCost, ...v }: any) => v);
  }
  return rest as T;
};

/** Strip cost prices from an order (its items and their products). */
export const sanitizeOrderForCustomer = <T extends Record<string, any>>(order: T): T => {
  if (!order) return order;
  const items = Array.isArray((order as any).items)
    ? (order as any).items.map((item: any) => {
        const { wholesalePrice: _cost, ...rest } = item;
        return { ...rest, product: stripProductCost(rest.product) };
      })
    : (order as any).items;
  return { ...order, items };
};
