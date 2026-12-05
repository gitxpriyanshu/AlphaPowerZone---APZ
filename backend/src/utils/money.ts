/** Money helpers shared by checkout, refunds, emails and invoices. */

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** What the customer pays in money (online or cash): the total minus what a gift card covered. */
export const amountDue = (o: { total: number; giftCardAmount?: number | null }) => Math.max(0, round2(o.total - (o.giftCardAmount || 0)));

/**
 * A refund on an order paid partly by gift card goes back the same way it came in:
 * the gift-card share onto the card, the rest as money.
 */
export const splitRefund = (amount: number, o: { total: number; giftCardAmount?: number | null }) => {
  const gift = o.giftCardAmount || 0;
  if (gift <= 0 || o.total <= 0) return { giftPart: 0, moneyPart: round2(amount) };
  const giftPart = Math.min(round2(amount), round2((amount * gift) / o.total));
  return { giftPart, moneyPart: round2(amount - giftPart) };
};
