import React, { useState, useEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  ShoppingBag, Heart, User, Menu, X, 
  Search, Zap, Wallet
} from 'lucide-react';
import { FiInstagram, FiTwitter, FiYoutube } from 'react-icons/fi';
import { useAuthStore } from '@store/authStore';
import { useCartStore } from '@store/cartStore';
import { useUIStore } from '@store/uiStore';
import { cn } from '@utils/cn';
import Button from '@components/ui/Button';
import InstallAppButton from '@components/ui/InstallAppButton';
import SearchOverlay from './SearchOverlay';
import { BUSINESS } from '@constants/business';

const Navbar: React.FC = () => {
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuthStore();
  const { openModal } = useUIStore();
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const closeSearch = React.useCallback(() => setIsSearchOpen(false), []);
  const { items } = useCartStore();
  const location = useLocation();

  const cartCount = items.reduce((acc, item) => acc + item.quantity, 0);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  const navLinks = [
    { label: 'Shop All', path: '/shop' },
    // Top-level category slugs (create these categories in the owner dashboard).
    { label: 'Supplements', path: '/shop/supplements' },
    { label: 'Footwear', path: '/shop/footwear' },
    { label: 'Clothing', path: '/shop/clothing' },
    { label: 'AI Fitness Plan', path: '/fitness' },
    { label: 'About', path: '/about' },
  ];

  return (
    <>
      <header className={cn(
        "fixed top-0 left-0 w-full z-[1000] transition-all duration-500",
        isScrolled ? "bg-white/80 backdrop-blur-xl border-b border-brand-border py-4" : "bg-transparent pb-5"
      )}>
        {/* Announcement Bar (in the page flow, so it never covers the logo) */}
        {!isScrolled && (
          <div className="w-full mb-4 bg-brand-text-primary text-white py-2 px-4 text-[10px] font-black uppercase tracking-[0.2em] flex items-center justify-center gap-4">
            <span className="flex items-center gap-2"><Zap size={11} className="text-brand-accent fill-brand-accent" /> Free shipping above ₹{BUSINESS.policy.freeShippingAbove.toLocaleString('en-IN')}</span>
            <span className="opacity-30 hidden sm:inline">|</span>
            <span className="hidden sm:flex items-center gap-2"><Wallet size={11} className="text-brand-accent" /> Cash on Delivery across India</span>
          </div>
        )}

        <div className="w-full px-6 md:px-12 flex items-center justify-between gap-4">
          {/* Logo */}
          <Link to="/" className="text-lg xl:text-xl font-black font-display italic uppercase tracking-tighter group flex items-center gap-3 shrink-0">
            <img src="/images/apz_logo_sm.png" alt="AlphaPowerZone Wolf Logo" width="35" height="40" className="h-8 md:h-10 w-auto object-contain" />
            <div className="hidden lg:block">
              Alpha<span className="text-brand-accent group-hover:text-brand-text-primary transition-colors duration-500">Power</span>Zone
            </div>
            <div className="hidden sm:block lg:hidden text-2xl">
              A<span className="text-brand-accent group-hover:text-brand-text-primary transition-colors duration-500">P</span>Z
            </div>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center justify-center gap-4 xl:gap-8 flex-1">
            {navLinks.map((link) => (
              <NavLink
                key={link.path}
                to={link.path}
                end
                className={({ isActive }) => cn(
                  "relative text-xs font-black uppercase tracking-widest transition-colors duration-300 py-2",
                  isActive ? "text-brand-accent" : "text-brand-text-primary hover:text-brand-accent"
                )}
              >
                {({ isActive }) => (
                  <>
                    {link.label}
                    {isActive && (
                      <motion.div 
                        layoutId="nav-underline"
                        className="absolute bottom-0 left-0 w-full h-[2px] bg-brand-accent"
                      />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          {/* Action Icons */}
          <div className="flex items-center gap-3 md:gap-5 shrink-0">
            <button onClick={() => setIsSearchOpen(true)} aria-label="Search products" className="text-brand-text-primary hover:text-brand-accent transition-colors">
              <Search size={20} />
            </button>
            <Link to="/wishlist" aria-label="Wishlist" className="relative text-brand-text-primary hover:text-brand-accent transition-colors hidden sm:block">
              <Heart size={20} />
            </Link>
            <button onClick={() => navigate('/cart')} aria-label={`Cart, ${cartCount} items`} className="relative text-brand-text-primary hover:text-brand-accent transition-colors">
              <ShoppingBag size={20} />
              <AnimatePresence>
                {cartCount > 0 && (
                  <motion.span 
                    key={cartCount}
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.5, opacity: 0 }}
                    className="absolute -top-2 -right-2 w-4 h-4 bg-brand-accent text-white text-[8px] font-black flex items-center justify-center rounded-full"
                  >
                    {cartCount}
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
            {isAuthenticated ? (
              <Link to="/profile" aria-label="My account">
                <div className="flex items-center gap-3 pl-4 border-l border-brand-border group">
                  <div className="w-8 h-8 rounded-full bg-brand-surface-alt flex items-center justify-center text-brand-text-muted group-hover:bg-brand-accent group-hover:text-white transition-all">
                    <User size={16} />
                  </div>
                  <span className="hidden lg:block text-[10px] font-black uppercase tracking-widest text-brand-text-muted group-hover:text-brand-text-primary transition-colors">
                    {user?.name?.split(' ')[0] || 'User'}
                  </span>
                </div>
              </Link>
            ) : (
              <button onClick={() => openModal('login')} aria-label="Sign in" className="flex items-center gap-3 pl-4 border-l border-brand-border group cursor-pointer">
                <div className="w-8 h-8 rounded-full bg-brand-surface-alt flex items-center justify-center text-brand-text-muted group-hover:bg-brand-accent group-hover:text-white transition-all">
                  <User size={16} />
                </div>
                <span className="hidden lg:block text-[10px] font-black uppercase tracking-widest text-brand-text-muted group-hover:text-brand-text-primary transition-colors">
                  Sign In
                </span>
              </button>
            )}

            {/* Mobile Menu Toggle */}
            <button 
              className="lg:hidden p-2 bg-brand-surface-alt rounded-brand-md"
              aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={isMobileMenuOpen}
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            >
              {isMobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <SearchOverlay open={isSearchOpen} onClose={closeSearch} />

      {/* Mobile Menu Overlay */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[1001]"
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed inset-y-0 right-0 w-full max-w-xs bg-white z-[1002] shadow-2xl p-10 flex flex-col"
            >
              <div className="flex justify-between items-center mb-16">
                <span className="text-xl font-black font-display italic uppercase">Menu</span>
                <button onClick={() => setIsMobileMenuOpen(false)} aria-label="Close menu" className="p-2 bg-brand-surface-alt rounded-full">
                  <X size={20} />
                </button>
              </div>
              <nav className="flex flex-col gap-8">
                {navLinks.map((link, i) => (
                  <motion.div
                    key={link.path}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.1 }}
                  >
                    <Link 
                      to={link.path} 
                      className="text-xl sm:text-2xl font-black font-display italic uppercase tracking-tighter hover:text-brand-accent transition-colors"
                    >
                      {link.label}
                    </Link>
                  </motion.div>
                ))}
              </nav>
              <div className="mt-auto space-y-6">
                <InstallAppButton />
                <Link to="/wishlist" className="block">
                  <Button variant="ghost" fullWidth>Wishlist</Button>
                </Link>
                {isAuthenticated ? (
                  <Link to="/profile" className="block">
                    <Button variant="outline" fullWidth>My Account</Button>
                  </Link>
                ) : (
                  <Button variant="outline" fullWidth onClick={() => { setIsMobileMenuOpen(false); openModal('login'); }}>Sign In</Button>
                )}
                {(BUSINESS.social.instagram || BUSINESS.social.twitter || BUSINESS.social.youtube) && (
                  <div className="flex justify-center gap-6 text-brand-text-muted">
                    {BUSINESS.social.instagram && <a href={BUSINESS.social.instagram} target="_blank" rel="noopener noreferrer" aria-label="Instagram"><FiInstagram size={20} /></a>}
                    {BUSINESS.social.twitter && <a href={BUSINESS.social.twitter} target="_blank" rel="noopener noreferrer" aria-label="X (Twitter)"><FiTwitter size={20} /></a>}
                    {BUSINESS.social.youtube && <a href={BUSINESS.social.youtube} target="_blank" rel="noopener noreferrer" aria-label="YouTube"><FiYoutube size={20} /></a>}
                  </div>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
};

export default Navbar;
