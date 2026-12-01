import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { BUSINESS } from '@constants/business';

type Section = { heading: string; body: React.ReactNode };
type PageDef = { title: string; intro: string; sections: Section[] };

const P = BUSINESS.policy;
const G = BUSINESS.grievanceOfficer;

const SellerDetails: React.FC = () => (
  <ul className="space-y-1">
    <li><strong>Seller:</strong> {BUSINESS.legalName || BUSINESS.brandName}</li>
    {BUSINESS.address && <li><strong>Address:</strong> {BUSINESS.address}</li>}
    {BUSINESS.gstin && <li><strong>GSTIN:</strong> {BUSINESS.gstin}</li>}
    {BUSINESS.fssai && <li><strong>FSSAI Lic. No.:</strong> {BUSINESS.fssai}</li>}
    {BUSINESS.supportEmail && <li><strong>Email:</strong> <a className="underline" href={`mailto:${BUSINESS.supportEmail}`}>{BUSINESS.supportEmail}</a></li>}
    {BUSINESS.supportPhone && <li><strong>Phone:</strong> <a className="underline" href={`tel:${BUSINESS.supportPhone}`}>{BUSINESS.supportPhone}</a></li>}
    {BUSINESS.supportHours && <li><strong>Support hours:</strong> {BUSINESS.supportHours}</li>}
  </ul>
);

const GrievanceDetails: React.FC = () => (
  <ul className="space-y-1">
    {G.name && <li><strong>Name:</strong> {G.name}</li>}
    <li><strong>Designation:</strong> {G.designation}</li>
    {G.email && <li><strong>Email:</strong> <a className="underline" href={`mailto:${G.email}`}>{G.email}</a></li>}
    {G.phone && <li><strong>Phone:</strong> {G.phone}</li>}
    <li>We acknowledge every complaint within 48 hours and aim to resolve it within 30 days.</li>
  </ul>
);

const PAGES: Record<string, PageDef> = {
  about: {
    title: 'About Us',
    intro: `${BUSINESS.brandName} is an online store for genuine gym supplements, sports nutrition, footwear and sportswear, with a free AI-powered fitness and diet planner.`,
    sections: [
      { heading: 'What we sell', body: 'Protein, creatine, fish oil, multivitamins and other supplements from leading brands, plus shoes and clothing for men, women and kids.' },
      { heading: '100% genuine products', body: 'All products are sourced through authorised distributors and wholesalers, sealed and within their shelf life. If you ever doubt a product, contact us before opening it.' },
      { heading: 'Business details', body: <SellerDetails /> },
    ],
  },
  contact: {
    title: 'Contact Us',
    intro: 'Questions about an order, a product or your fitness plan? We are happy to help.',
    sections: [
      { heading: 'Customer support', body: <SellerDetails /> },
      ...(BUSINESS.whatsapp
        ? [{ heading: 'WhatsApp', body: <a className="underline" href={`https://wa.me/${BUSINESS.whatsapp}`} target="_blank" rel="noreferrer">Chat with us on WhatsApp</a> }]
        : []),
      { heading: 'Grievance Officer', body: <GrievanceDetails /> },
      { heading: 'Order help', body: <>Track an order any time from <Link className="underline" to="/track-order">Track Order</Link>. Please keep your Order ID handy when you contact us.</> },
    ],
  },
  terms: {
    title: 'Terms & Conditions',
    intro: `These terms apply to every purchase on the ${BUSINESS.brandName} website. By placing an order you agree to them.`,
    sections: [
      { heading: 'Products and prices', body: 'Prices are in Indian Rupees and inclusive of all taxes unless stated otherwise. MRP, net quantity, manufacturer details and country of origin are shown on each product page. We may correct pricing errors and cancel affected orders with a full refund.' },
      { heading: 'Orders', body: 'An order is confirmed when payment succeeds or, for Cash on Delivery, when we confirm it. We may cancel orders for stock unavailability, suspected fraud or undeliverable addresses; any amount paid is refunded.' },
      { heading: 'Payments', body: 'Online payments are processed securely by Razorpay. We never see or store your card or UPI details. Cash on Delivery may be unavailable for some PIN codes or order values.' },
      { heading: 'Health information', body: 'Supplements are not medicines and are not intended to diagnose, treat or cure any disease. The AI fitness plan is general guidance, not medical advice. Consult a doctor before starting supplements or a new diet, especially if you are under 18, pregnant or have a medical condition.' },
      { heading: 'Liability', body: 'Our liability for any order is limited to the amount paid for that order, except where the law says otherwise.' },
      { heading: 'Governing law', body: 'These terms are governed by the laws of India. Complaints can be raised with our Grievance Officer (see Contact Us).' },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    intro: 'We collect only what we need to deliver your orders and fitness plans, and we never sell your data.',
    sections: [
      { heading: 'What we collect', body: 'Name, email, phone, delivery addresses and order history. If you use the AI planner: height, weight, age, gender, goals, activity, diet type and any health conditions you choose to share.' },
      { heading: 'Why we use it', body: 'To process and deliver orders, send order updates, provide customer support, generate your fitness plan, prevent fraud and meet legal (GST/accounting) obligations.' },
      { heading: 'Who we share it with', body: 'Only with service providers needed to run the store: payment gateway (Razorpay), courier partners (name, phone, address), cloud hosting, and the AI provider that generates your plan (without your name, email or phone).' },
      { heading: 'Payments', body: 'Card and UPI details are handled by Razorpay. We do not store them.' },
      { heading: 'Your choices', body: `You can view and update your profile any time. To delete your account and personal data, email ${BUSINESS.supportEmail || 'our support team'}. Order and invoice records may be kept as required by tax law.` },
      { heading: 'Security', body: 'Passwords are stored hashed, connections are encrypted (HTTPS), and access to customer data is restricted.' },
      { heading: 'Contact', body: <GrievanceDetails /> },
    ],
  },
  refund: {
    title: 'Returns, Exchanges & Refunds',
    intro: 'We want you to be happy with every order. Here is how returns work for each category.',
    sections: [
      { heading: 'Shoes & clothing', body: `Unused items with original tags and box can be returned or exchanged for another size within ${P.returnWindowDays} days of delivery.` },
      { heading: 'Supplements & nutrition', body: 'For hygiene and safety, opened or used supplements cannot be returned. We will replace or refund if the product is damaged, expired, wrong or has a broken seal on arrival. Please report it within 48 hours of delivery with photos/video of the package.' },
      { heading: 'How to request', body: <>Contact us with your Order ID and photos (see <Link className="underline" to="/contact">Contact Us</Link>). Once approved we arrange a pickup where available.</> },
      { heading: 'Refunds', body: `Approved refunds are issued to the original payment method within ${P.refundDays} after we receive and check the item. For Cash on Delivery orders we refund to your bank account or UPI ID.` },
      { heading: 'Cancellations', body: 'You can cancel an order from your account until it is shipped. Prepaid cancellations are refunded in full.' },
    ],
  },
  shipping: {
    title: 'Shipping Policy',
    intro: 'We ship across India through trusted courier partners.',
    sections: [
      { heading: 'Charges', body: `Free shipping on orders above ₹${P.freeShippingAbove}. A flat ₹${P.shippingFee} applies to smaller orders.` },
      { heading: 'Timelines', body: `Orders are dispatched within ${P.dispatchDays} and usually delivered within ${P.deliveryDays}, depending on your PIN code.` },
      { heading: 'Tracking', body: <>You will receive tracking updates once your order ships. You can also check status on <Link className="underline" to="/track-order">Track Order</Link>.</> },
      { heading: 'Cash on Delivery', body: 'COD is available on eligible PIN codes. Please keep the exact amount ready. Repeatedly refused COD orders may lose COD eligibility.' },
      { heading: 'Damaged parcels', body: 'Do not accept a visibly tampered or damaged parcel, or record an unboxing video and contact us within 48 hours.' },
    ],
  },
};

const PATH_TO_KEY: Record<string, string> = {
  '/about': 'about',
  '/contact': 'contact',
  '/terms': 'terms',
  '/privacy': 'privacy',
  '/refund-policy': 'refund',
  '/returns': 'refund',
  '/shipping': 'shipping',
};

const LegalPage: React.FC = () => {
  const { pathname } = useLocation();
  const page = PAGES[PATH_TO_KEY[pathname] || 'about'];

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-6 md:px-12">
      <Helmet>
        <title>{`${page.title} | ${BUSINESS.brandName}`}</title>
        <meta name="description" content={page.intro} />
      </Helmet>
      <article className="max-w-3xl mx-auto">
        <h1 className="text-3xl md:text-4xl font-black uppercase tracking-tight text-brand-text-primary mb-4">{page.title}</h1>
        <p className="text-brand-text-secondary leading-relaxed mb-10">{page.intro}</p>
        <div className="space-y-8">
          {page.sections.map((s) => (
            <section key={s.heading}>
              <h2 className="text-lg font-bold text-brand-text-primary mb-2">{s.heading}</h2>
              <div className="text-sm md:text-base text-brand-text-secondary leading-relaxed">{s.body}</div>
            </section>
          ))}
        </div>
        <p className="mt-12 text-xs text-brand-text-muted">Last updated: December 2026</p>
      </article>
    </div>
  );
};

export default LegalPage;
