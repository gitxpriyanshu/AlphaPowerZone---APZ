/**
 * ─────────────────────────────────────────────────────────────────────────────
 *  BUSINESS DETAILS — FILL THESE IN BEFORE GOING LIVE.
 *  They are shown in the footer, Contact page and policy pages, and are
 *  required by Indian e-commerce rules (Consumer Protection (E-Commerce)
 *  Rules 2020, Legal Metrology, FSSAI) and by Razorpay for live payments.
 *  Any field left empty is simply hidden on the website.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const BUSINESS = {
  brandName: 'AlphaPowerZone',
  /** Registered legal name of the business (proprietorship / LLP / Pvt Ltd). */
  legalName: '',
  /** Full registered address incl. PIN code. */
  address: '',
  gstin: '',
  /** FSSAI licence / registration number (required to sell supplements). */
  fssai: '',
  supportEmail: '',
  supportPhone: '',
  /** WhatsApp number in international format without + or spaces, e.g. 919876543210 */
  whatsapp: '',
  supportHours: 'Mon–Sat, 10:00 AM – 7:00 PM IST',

  /** Grievance Officer (mandatory under Consumer Protection (E-Commerce) Rules, 2020). */
  grievanceOfficer: {
    name: '',
    designation: 'Grievance Officer',
    email: '',
    phone: '',
  },

  /** Store policies — review and adjust to how you actually operate. */
  policy: {
    /** Days after delivery within which shoes/apparel can be returned or exchanged. */
    returnWindowDays: 7,
    freeShippingAbove: 999,
    shippingFee: 50,
    dispatchDays: '1–2 business days',
    deliveryDays: '3–7 business days',
    refundDays: '5–7 business days',
  },

  social: {
    instagram: '',
    youtube: '',
    facebook: '',
    twitter: '',
  },
} as const;
