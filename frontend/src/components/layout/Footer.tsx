import React from 'react';
import { Link } from 'react-router-dom';
import { Mail, Phone, MapPin } from 'lucide-react';
import { FiInstagram, FiTwitter, FiYoutube, FiFacebook } from 'react-icons/fi';
import { BUSINESS } from '@constants/business';
import InstallAppButton from '@components/ui/InstallAppButton';

const Footer: React.FC = () => {
  const currentYear = new Date().getFullYear();

  const footerSections = [
    {
      title: 'Shop',
      links: [
        { label: 'All Products', path: '/shop' },
        { label: 'AI Fitness Plan', path: '/fitness' },
        { label: 'Progress Tracker', path: '/tracker' },
        { label: 'Wishlist', path: '/wishlist' },
        { label: 'Gift Cards', path: '/gift-cards' },
      ]
    },
    {
      title: 'Company',
      links: [
        { label: 'About Us', path: '/about' },
        { label: 'Contact Us', path: '/contact' },
        { label: 'Terms & Conditions', path: '/terms' },
        { label: 'Privacy Policy', path: '/privacy' },
      ]
    },
    {
      title: 'Support',
      links: [
        { label: 'Track Order', path: '/track-order' },
        { label: 'Returns & Refunds', path: '/refund-policy' },
        { label: 'Shipping Policy', path: '/shipping' },
        { label: 'Grievance Officer', path: '/contact' },
      ]
    }
  ];

  const socials = [
    { Icon: FiInstagram, url: BUSINESS.social.instagram, label: 'Instagram' },
    { Icon: FiTwitter, url: BUSINESS.social.twitter, label: 'Twitter' },
    { Icon: FiYoutube, url: BUSINESS.social.youtube, label: 'YouTube' },
    { Icon: FiFacebook, url: BUSINESS.social.facebook, label: 'Facebook' },
  ].filter((s) => s.url);

  return (
    <footer className="bg-white border-t border-brand-border pt-20 pb-10 px-6 md:px-12 lg:px-24 overflow-hidden">
      <div className="max-w-7xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-12 xl:gap-24 mb-16">
          {/* Brand Info */}
          <div className="lg:col-span-4 space-y-8">
            <Link to="/" className="flex items-center gap-6 mb-6 group">
              <img src="/images/apz_logo_sm.png" alt="APZ Wolf" width="80" height="91" loading="lazy" className="w-20 h-auto object-contain transform group-hover:scale-110 transition-transform duration-500" />
              <div className="text-4xl xl:text-5xl font-black font-display italic uppercase tracking-tighter leading-[0.85]">
                <span className="block text-brand-text-primary">Alpha</span>
                <span className="block text-brand-accent">Power</span>
                <span className="block text-brand-text-primary">Zone</span>
              </div>
            </Link>
            <p className="text-sm text-brand-text-secondary leading-relaxed max-w-sm">
              Engineered for those who demand more. APZ is the pinnacle of performance gear, supplements, and AI-driven training intelligence.
            </p>
            {socials.length > 0 && (
              <div className="flex gap-4">
                {socials.map(({ Icon, url, label }) => (
                  <a key={label} href={url} target="_blank" rel="noreferrer" aria-label={label} className="w-10 h-10 rounded-full bg-brand-surface-alt flex items-center justify-center text-brand-text-primary hover:bg-brand-accent hover:text-white transition-all transform hover:-translate-y-1">
                    <Icon size={18} />
                  </a>
                ))}
              </div>
            )}
            <InstallAppButton className="max-w-xs" />
            <div className="space-y-3 pt-4">
              {BUSINESS.supportEmail && (
                <a href={`mailto:${BUSINESS.supportEmail}`} className="flex items-center gap-3 text-xs text-brand-text-muted font-bold tracking-widest">
                  <Mail size={14} className="text-brand-accent" /> {BUSINESS.supportEmail}
                </a>
              )}
              {BUSINESS.supportPhone && (
                <a href={`tel:${BUSINESS.supportPhone}`} className="flex items-center gap-3 text-xs text-brand-text-muted font-bold uppercase tracking-widest">
                  <Phone size={14} className="text-brand-accent" /> {BUSINESS.supportPhone}
                </a>
              )}
              {BUSINESS.address && (
                <div className="flex items-start gap-3 text-xs text-brand-text-muted font-bold tracking-wide">
                  <MapPin size={14} className="text-brand-accent mt-0.5 shrink-0" /> {BUSINESS.address}
                </div>
              )}
            </div>
          </div>

          {/* Links Grid */}
          <div className="lg:col-span-8 grid grid-cols-2 md:grid-cols-3 gap-12">
            {footerSections.map((section, i) => (
              <div key={i} className="space-y-6">
                <h4 className="text-xs font-black uppercase tracking-[0.2em] text-brand-text-primary">{section.title}</h4>
                <ul className="space-y-4">
                  {section.links.map((link, j) => (
                    <li key={j}>
                      <Link to={link.path} className="text-sm text-brand-text-secondary hover:text-brand-accent transition-colors">
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-10 border-t border-brand-border flex flex-col md:flex-row items-center justify-between gap-8">
          <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">
            © {currentYear} {(BUSINESS.legalName || BUSINESS.brandName).toUpperCase()}. ALL RIGHTS RESERVED.
            {BUSINESS.gstin && <><span className="mx-2">|</span> GSTIN: {BUSINESS.gstin}</>}
            {BUSINESS.fssai && <><span className="mx-2">|</span> FSSAI LIC. NO.: {BUSINESS.fssai}</>}
          </p>
          <div className="flex items-center gap-6 opacity-40 grayscale hover:grayscale-0 hover:opacity-100 transition-all">
            {['Visa', 'Mastercard', 'Razorpay', 'UPI', 'COD'].map((method) => (
              <span key={method} className="text-[10px] font-black uppercase tracking-widest border border-brand-text-primary px-2 py-1 rounded">
                {method}
              </span>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
