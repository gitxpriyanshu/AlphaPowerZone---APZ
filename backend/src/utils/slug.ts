/** "Whey Protein 1kg & More" → "whey-protein-1kg-and-more" */
export const toSlug = (name: string) =>
  String(name).trim().toLowerCase().replace(/&/g, ' and ').replace(/\s+/g, '-').replace(/[^\w-]+/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');

/** A slug that isn't taken yet (adds a short suffix when it is). */
export const uniqueSlug = async (base: string, exists: (slug: string) => Promise<boolean>) => {
  const slug = toSlug(base) || 'item';
  return (await exists(slug)) ? `${slug}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}` : slug;
};
