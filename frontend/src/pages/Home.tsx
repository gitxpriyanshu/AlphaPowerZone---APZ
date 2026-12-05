import React, { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import { BUSINESS } from '@constants/business';
import { imgUrl } from '@utils/image';
import { motion, useScroll, useTransform } from 'framer-motion';
import SEO from '@components/layout/SEO';
import { homeJsonLd } from '@utils/seo';
import { Link } from 'react-router-dom';
import { ArrowRight, ShieldCheck, Truck, RefreshCw, Wallet, Star, ChevronRight, BadgeCheck } from 'lucide-react';
import Button from '@components/ui/Button';
import ProductCard from '@components/product/ProductCard';
import RecentlyViewed from '@components/product/RecentlyViewed';
import Skeleton from '@components/ui/Skeleton';
import { useProducts } from '@hooks/useProducts';
import { useData } from '../context/DataContext';

const Home: React.FC = () => {
  const { categories: dbCategories } = useData();
  // Best sellers = most ordered; Fresh Drop = newest. Both only show in-stock items.
  const bestFilters = React.useMemo(() => ({ limit: 4, sort: 'bestselling', inStock: 'true' }), []);
  const newFilters = React.useMemo(() => ({ limit: 4, sort: 'newest', inStock: 'true' }), []);
  const { products: featuredProducts, isLoading } = useProducts(bestFilters);
  const { products: newArrivals, isLoading: newLoading } = useProducts(newFilters);
  // Real reviews from customers who bought and received the product.
  const { data: featuredReviews = [] } = useQuery<any[]>({
    queryKey: ['featured-reviews'],
    queryFn: async () => (await axiosInstance.get('/reviews/featured', { silent: true } as any)).data.data,
    staleTime: 5 * 60_000,
  });
  const policy = BUSINESS.policy;

  // Hero Animations
  const heroRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"]
  });
  const y = useTransform(scrollYProgress, [0, 1], ["0%", "50%"]);
  const opacity = useTransform(scrollYProgress, [0, 1], [1, 0]);

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.1, delayChildren: 0.3 }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 20 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] } }
  };

  const wordRevealVariants: any = {
    hidden: { opacity: 0, y: 50 },
    visible: (i: number) => ({
      opacity: 1,
      y: 0,
      transition: { delay: i * 0.1, duration: 0.8, ease: [0.22, 1, 0.36, 1] }
    })
  };

  return (
    <div className="overflow-hidden">
      <SEO path="/" jsonLd={homeJsonLd()} />

      {/* SECTION 1: HERO */}
      <section ref={heroRef} className="relative min-h-screen flex items-center pt-20 px-6 md:px-12 lg:px-24 overflow-hidden bg-brand-background">
        {/* Background Accent Shapes */}
        <div className="absolute inset-0 z-0 pointer-events-none">
          <motion.div 
            animate={{ 
              scale: [1, 1.2, 1],
              rotate: [0, 90, 0],
              x: [0, 50, 0],
              y: [0, 30, 0]
            }}
            transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
            className="absolute -top-24 -right-24 w-96 h-96 bg-brand-accent/5 rounded-full blur-3xl" 
          />
          <motion.div 
            animate={{ 
              scale: [1, 1.1, 1],
              rotate: [0, -45, 0],
              x: [0, -30, 0]
            }}
            transition={{ duration: 15, repeat: Infinity, ease: "linear" }}
            className="absolute bottom-24 -left-24 w-80 h-80 bg-brand-accent/10 rounded-full blur-3xl" 
          />
        </div>

        <motion.div style={{ opacity, y }} className="relative z-10 w-full grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
          <div className="max-w-2xl">
            <div className="flex flex-wrap gap-x-3 gap-y-1 mb-6">
              {"Engineered For Performance".split(" ").map((word, i) => (
                <div key={i} className="overflow-hidden pb-4 -mb-4 pr-2 max-w-full">
                  <motion.span
                    custom={i}
                    variants={wordRevealVariants}
                    initial="hidden"
                    animate="visible"
                    className="block text-[6.2vw] leading-tight sm:text-4xl md:text-5xl lg:text-5xl xl:text-5xl 2xl:text-6xl font-black font-display tracking-tighter italic uppercase text-brand-text-primary"
                  >
                    {word}
                  </motion.span>
                </div>
              ))}
            </div>
            <motion.p 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.8, duration: 0.8 }}
              className="text-lg md:text-xl text-brand-text-secondary mb-10 max-w-lg leading-relaxed"
            >
              Genuine supplements, sports shoes and sportswear at fair prices, with Cash on Delivery across India. Plus a free AI fitness and diet plan.
            </motion.p>
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 1, duration: 0.8 }}
              className="flex flex-col sm:flex-row gap-4"
            >
              <Link to="/shop">
                <Button size="xl" className="w-full sm:w-auto px-12 group">
                  Shop Collection
                  <ArrowRight className="ml-2 w-5 h-5 transition-transform group-hover:translate-x-1" />
                </Button>
              </Link>
              <Link to="/fitness">
                <Button variant="ghost" size="xl" className="w-full sm:w-auto px-10">
                  Explore Fitness AI
                </Button>
              </Link>
            </motion.div>
          </div>

          <motion.div 
            initial={{ opacity: 0, scale: 0.9, x: 50 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            transition={{ delay: 0.5, duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
            className="hidden lg:block relative"
          >
            <div className="relative aspect-square">
              <div className="absolute inset-0 bg-brand-accent/5 rounded-brand-xl rotate-3 scale-105" />
              <img 
                src="https://images.unsplash.com/photo-1540497077202-7c8a3999166f?q=70&w=900&auto=format&fit=crop"
                srcSet="https://images.unsplash.com/photo-1540497077202-7c8a3999166f?q=70&w=600&auto=format&fit=crop 600w, https://images.unsplash.com/photo-1540497077202-7c8a3999166f?q=70&w=900&auto=format&fit=crop 900w, https://images.unsplash.com/photo-1540497077202-7c8a3999166f?q=70&w=1300&auto=format&fit=crop 1300w"
                sizes="40vw"
                width={900}
                height={900}
                alt="Athlete training in a gym" 
                className="w-full h-full object-cover rounded-brand-xl shadow-brand-xl relative z-10"
              />
              <motion.div 
                animate={{ y: [0, -20, 0] }}
                transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                className="absolute -bottom-8 -left-8 bg-white p-6 rounded-brand-lg shadow-brand-lg z-20 border border-brand-border"
              >
                <p className="text-xs font-mono uppercase tracking-widest text-brand-text-muted mb-1">Sealed &amp; authentic</p>
                <p className="text-lg font-bold font-display italic">100% GENUINE</p>
              </motion.div>
            </div>
          </motion.div>
        </motion.div>

        {/* Scroll Indicator */}
        <motion.div 
          animate={{ y: [0, 10, 0] }}
          transition={{ duration: 2, repeat: Infinity }}
          className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 text-brand-text-muted"
        >
          <span className="text-[10px] font-mono uppercase tracking-widest">Scroll</span>
          <div className="w-[1px] h-12 bg-gradient-to-b from-brand-accent to-transparent" />
        </motion.div>
      </section>

      {/* SECTION 2: CATEGORY SHOWCASE */}
      <section className="py-24 px-6 md:px-12 lg:px-24 bg-white">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-end justify-between mb-12">
            <div>
              <p className="text-xs font-mono uppercase tracking-widest text-brand-accent font-bold mb-2">Collections</p>
              <h2 className="text-4xl md:text-5xl font-black font-display italic uppercase tracking-tighter">Shop By Category</h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {dbCategories.slice(0, 3).map((cat: any, i: number) => (
              <motion.div
                key={cat.id}
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="group relative h-[360px] md:h-[520px] rounded-brand-xl overflow-hidden cursor-pointer"
              >
                <Link to={`/shop?category=${cat.slug}`}>
                  <img src={cat.image ? imgUrl(cat.image, 900) : 'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?q=70&w=900&auto=format&fit=crop'} alt={cat.name} loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent transition-opacity duration-300 group-hover:opacity-90" />
                  <div className="absolute bottom-10 left-10 text-white">
                    <h3 className="text-3xl font-black font-display uppercase italic tracking-tighter mb-4">{cat.name}</h3>
                    <Button variant="outline" className="text-white border-white hover:bg-white hover:text-black">
                      View Range
                    </Button>
                  </div>
                </Link>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Pick up where you left off (only for shoppers who have looked at products) */}
      <div className="px-6 md:px-12 lg:px-24 bg-white">
        <RecentlyViewed className="max-w-7xl mx-auto mt-0 pb-20" />
      </div>

      {/* SECTION 3: BEST SELLERS */}
      <section className="py-24 px-6 md:px-12 lg:px-24 bg-brand-surface-alt">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-end justify-between mb-12">
            <div>
              <p className="text-xs font-mono uppercase tracking-widest text-brand-accent font-bold mb-2">Trending Now</p>
              <h2 className="text-4xl md:text-5xl font-black font-display italic uppercase tracking-tighter">Best Sellers</h2>
            </div>
            <Link to="/shop?sort=bestselling" className="group flex items-center gap-2 text-brand-text-secondary hover:text-brand-accent transition-colors font-bold uppercase tracking-widest text-xs">
              View All
              <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} variant="card" />
              ))
            ) : (
              featuredProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))
            )}
          </div>
        </div>
      </section>

      {/* SECTION 4: FITNESS AI TEASER */}
      <section className="py-24 px-6 md:px-12 lg:px-24 bg-brand-accent-light relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-96 h-96 bg-brand-accent/10 rounded-full blur-3xl animate-pulse" />
        <div className="max-w-5xl mx-auto text-center relative z-10">
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true }}
            className="inline-flex items-center gap-2 bg-brand-accent/20 text-brand-accent-hover px-4 py-2 rounded-full font-bold uppercase tracking-widest text-xs mb-8"
          >
            <div className="w-2 h-2 bg-brand-accent rounded-full animate-ping" />
            Next Gen Fitness
          </motion.div>
          <h2 className="text-4xl md:text-6xl font-black font-display italic uppercase tracking-tighter mb-6 leading-[0.9]">
            Your AI Fitness Coach <br /> <span className="text-brand-accent">Powered By APZ</span>
          </h2>
          <p className="text-xl text-brand-text-secondary mb-12 max-w-2xl mx-auto">
            Stop guessing. Our AI analyzes your biometrics to build the ultimate performance blueprint tailored to your exact physiology.
          </p>
          
          <div className="flex flex-wrap justify-center gap-4 mb-12">
            {['BMI Analysis', 'Personalized Plans', 'Supplement Guide'].map((p) => (
              <div key={p} className="bg-white px-6 py-3 rounded-full border border-brand-accent/20 shadow-brand-sm font-bold uppercase tracking-widest text-xs">
                {p}
              </div>
            ))}
          </div>

          <Link to="/fitness">
            <Button size="xl" className="px-12">Get Your Free Plan</Button>
          </Link>
        </div>
      </section>

      {/* SECTION 5: TRUST SIGNALS */}
      <section className="py-20 px-6 md:px-12 lg:px-24 bg-white border-y border-brand-border">
        <div className="max-w-7xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-12">
          {[
            { icon: <Truck />, title: 'Free Shipping', desc: `On orders above ₹${policy.freeShippingAbove.toLocaleString('en-IN')}`, to: '/shipping' },
            { icon: <Wallet />, title: 'Cash on Delivery', desc: 'Pay when it arrives, or online', to: '/shipping' },
            { icon: <RefreshCw />, title: 'Easy Returns', desc: `${policy.returnWindowDays}-day returns on shoes & apparel`, to: '/returns' },
            { icon: <ShieldCheck />, title: '100% Genuine', desc: 'Sealed, authentic products only', to: '/about' },
          ].map((item, i) => (
            <Link key={i} to={item.to} className="flex items-center gap-5 group">
              <div className="w-14 h-14 bg-brand-surface-alt rounded-brand-lg flex items-center justify-center text-brand-accent">
                {React.cloneElement(item.icon as React.ReactElement<any>, { size: 28 })}
              </div>
              <div>
                <h4 className="font-bold font-display uppercase tracking-tight italic group-hover:text-brand-accent transition-colors">{item.title}</h4>
                <p className="text-sm text-brand-text-muted">{item.desc}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* SECTION 6: NEW ARRIVALS */}
      <section className="py-24 px-6 md:px-12 lg:px-24 bg-white">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-end justify-between mb-12">
            <div>
              <p className="text-xs font-mono uppercase tracking-widest text-brand-accent font-bold mb-2">New Season</p>
              <h2 className="text-4xl md:text-5xl font-black font-display italic uppercase tracking-tighter">Fresh Drop</h2>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {newLoading ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} variant="card" />)
            ) : (
              newArrivals.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))
            )}
          </div>
        </div>
      </section>

      {/* SECTION 7: WHAT CUSTOMERS SAY (real, verified-buyer reviews; hidden until there are some) */}
      {featuredReviews.length > 0 && (
        <section className="py-24 px-6 md:px-12 lg:px-24 bg-brand-text-primary text-white overflow-hidden">
          <div className="max-w-7xl mx-auto text-center mb-16">
            <p className="text-xs font-mono uppercase tracking-widest text-brand-accent font-bold mb-2">Customer Reviews</p>
            <h2 className="text-3xl sm:text-4xl md:text-5xl font-black font-display italic uppercase tracking-tighter">What Our Customers Say</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8 max-w-7xl mx-auto">
            {featuredReviews.slice(0, 3).map((rev: any, i: number) => (
              <motion.div
                key={rev.id}
                initial={{ opacity: 0, scale: 0.95 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="bg-white/5 border border-white/10 p-8 md:p-10 rounded-brand-xl backdrop-blur-md flex flex-col"
              >
                <div className="flex gap-0.5 mb-4" aria-label={`${rev.rating} out of 5 stars`}>
                  {Array.from({ length: 5 }).map((_, j) => (
                    <Star key={j} size={16} className={j < rev.rating ? 'text-brand-accent fill-brand-accent' : 'text-white/20'} />
                  ))}
                </div>
                {rev.title && <p className="font-bold mb-2">{rev.title}</p>}
                <p className="text-zinc-300 text-base mb-8 leading-relaxed line-clamp-5">"{rev.body}"</p>
                <div className="mt-auto flex items-center gap-4">
                  <div className="w-11 h-11 bg-brand-accent rounded-full flex items-center justify-center font-bold text-lg text-brand-text-primary">
                    {rev.user.name[0]}
                  </div>
                  <div className="text-left min-w-0">
                    <p className="font-bold">{rev.user.name}</p>
                    <p className="text-xs text-zinc-400 flex items-center gap-1">
                      <BadgeCheck size={12} className="text-emerald-400" /> Verified buyer ·{' '}
                      <Link to={`/product/${rev.product.slug}`} className="underline hover:text-white truncate">{rev.product.name}</Link>
                    </p>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default Home;
