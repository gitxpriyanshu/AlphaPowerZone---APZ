import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import SEO from '@components/layout/SEO';
import { productJsonLd, productDescription } from '@utils/seo';
import { imgUrl, imgSrcSet } from '@utils/image';
import { 
  Star, Share2, Heart, ShoppingCart, ShieldCheck, 
  Truck, RefreshCw, ChevronRight, Plus, Minus, Check, Gift 
} from 'lucide-react';
import { useRewardsConfig, pointsOn } from '@hooks/useRewards';
import { useQuery } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import { cn } from '@utils/cn';
import Button from '@components/ui/Button';
import Badge from '@components/ui/Badge';
import Skeleton from '@components/ui/Skeleton';
import ProductCard from '@components/product/ProductCard';
import { useCartStore } from '@store/cartStore';
import { useWishlistStore } from '@store/wishlistStore';
import toast from 'react-hot-toast';
import { MAX_QTY_PER_ITEM } from '@store/cartStore';
import DeliveryCheck from '@components/product/DeliveryCheck';
import NotifyMe from '@components/product/NotifyMe';
import ProductReviews from '@components/product/ProductReviews';
import ProductQuestions from '@components/product/ProductQuestions';
import SizeGuide from '@components/product/SizeGuide';
import BoughtTogether from '@components/product/BoughtTogether';
import RecentlyViewed from '@components/product/RecentlyViewed';
import { useRecentlyViewedStore } from '@store/recentlyViewedStore';
import { BUSINESS } from '@constants/business';
import { AUDIENCE_LABELS } from '@typeDefs/product';
import {
  activeVariants, optionFieldsOf, optionValues, findVariant, isValueAvailable, isValueValid,
  defaultSelection, priceRange, variantLabel, formatBestBefore, OPTION_LABELS, type OptionField, type Selection,
} from '@utils/variants';

const ProductDetail: React.FC = () => {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const linkedVariantId = searchParams.get('variant');
  const [activeImage, setActiveImage] = useState(0);
  const { data: rewardsCfg } = useRewardsConfig();
  const [quantity, setQuantity] = useState(1);
  const [selection, setSelection] = useState<Selection>({});
  const [activeTab, setActiveTab] = useState('description');
  const location = useLocation();
  
  const { addItem: addToCart } = useCartStore();
  const { isInWishlist, addItem: addToWishlist, removeItem: removeFromWishlist } = useWishlistStore();

  const { data: product, isLoading, error } = useQuery({
    queryKey: ['product', slug],
    queryFn: async () => {
      const { data } = await axiosInstance.get(`/products/${slug}`);
      return data.data;
    },
  });

  const { data: relatedProducts } = useQuery({
    queryKey: ['related-products', product?.categoryId],
    queryFn: async () => {
      const url = product.category ? `/products?category=${product.category.slug}&limit=4` : `/products?limit=4`;
      const { data } = await axiosInstance.get(url);
      return data.data.products.filter((p: any) => p.id !== product.id);
    },
    enabled: !!product,
  });

  // Remember this product for "Recently viewed" (on this device).
  const rememberViewed = useRecentlyViewedStore((s) => s.add);
  useEffect(() => {
    if (product?.id) rememberViewed(product.id);
  }, [product?.id, rememberViewed]);

  const variants = useMemo(() => (product ? activeVariants(product) : []), [product]);
  const optionFields = useMemo(() => optionFieldsOf(variants), [variants]);

  // Reset choices when moving to another product.
  useEffect(() => {
    // A link to one option (e.g. from a back-in-stock message) opens with that option chosen.
    const linked = linkedVariantId ? variants.find((v) => v.id === linkedVariantId) : undefined;
    setSelection(linked ? Object.fromEntries(optionFieldsOf(variants).map((f) => [f, linked[f]!])) : defaultSelection(variants));
    setQuantity(1);
    setActiveImage(0);
  }, [variants]);

  // Phones: a buy bar sticks to the bottom once the main Add to Cart button scrolls out of view.
  const [ctaEl, setCtaEl] = useState<HTMLDivElement | null>(null);
  const [ctaVisible, setCtaVisible] = useState(true);
  useEffect(() => {
    if (!ctaEl) return;
    const io = new IntersectionObserver(([e]) => setCtaVisible(e.isIntersecting || e.boundingClientRect.top > 0), { threshold: 0 });
    io.observe(ctaEl);
    return () => io.disconnect();
  }, [ctaEl]);

  // Links to #reviews or #questions (e.g. from the "your question has an answer" email) open that tab.
  const hasProduct = !!product;
  useEffect(() => {
    const tab = location.hash.slice(1);
    if (!hasProduct || !['reviews', 'questions'].includes(tab)) return;
    setActiveTab(tab);
    requestAnimationFrame(() => document.getElementById('reviews')?.scrollIntoView({ block: 'start' }));
  }, [hasProduct, location.hash]);

  if (isLoading) return <div className="pt-32 px-6 lg:px-24"><Skeleton variant="rectangular" className="h-[600px]" /></div>;
  if (error || !product) return <div className="pt-32 text-center"><SEO title="Product not found" noindex />Product not found</div>;

  const inWishlist = isInWishlist(product.id);

  const selectedVariant = findVariant(variants, selection);
  const missingOption = optionFields.find((f) => !selection[f]);
  const range = priceRange(product);
  const price = selectedVariant?.price ?? range.min;
  const mrp = selectedVariant ? selectedVariant.comparePrice : product.comparePrice;
  const stock = selectedVariant ? selectedVariant.stock : product.stock;
  const maxQty = Math.max(1, Math.min(MAX_QTY_PER_ITEM, stock));
  const outOfStock = product.stock === 0 || (!!selectedVariant && stock <= 0);
  const images: string[] = selectedVariant?.images?.length ? selectedVariant.images : product.images;

  const choose = (field: OptionField, value: string) => {
    setActiveImage(0);
    setQuantity(1);
    setSelection((prev) => {
      const next = { ...prev, [field]: value };
      // Drop other choices that no longer exist with this value (e.g. colour not made in this size).
      for (const f of optionFields) {
        if (f !== field && next[f] && !isValueValid(variants, next, f, next[f]!)) delete next[f];
      }
      return next;
    });
  };

  /** "Choose 9" from the size guide. */
  const pickSize = (value: string) => {
    if (!optionValues(variants, 'size').includes(value)) return toast.error(`Size ${value} is not sold in this product`);
    choose('size', value);
  };

  const handleAddToCart = () => {
    if (missingOption) {
      toast.error(`Please select a ${OPTION_LABELS[missingOption].toLowerCase()}`);
      return false;
    }
    if (variants.length && !selectedVariant) {
      toast.error('This combination is not available');
      return false;
    }
    if (stock <= 0) {
      toast.error('This option is out of stock');
      return false;
    }
    addToCart(product, quantity, selectedVariant);
    toast.success('Added to cart');
    return true;
  };

  const handleBuyNow = () => {
    if (handleAddToCart()) navigate('/checkout');
  };

  const toggleWishlist = () => {
    if (inWishlist) {
      removeFromWishlist(product.id);
      toast.success('Removed from wishlist');
    } else {
      addToWishlist(product);
      toast.success('Added to wishlist');
    }
  };

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-6 md:px-12 lg:px-24">
      <SEO
        title={product.name}
        description={productDescription(product)}
        path={`/product/${product.slug}`}
        image={product.images?.[0]}
        type="product"
        price={priceRange(product).min}
        jsonLd={productJsonLd(product)}
      />

      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-brand-text-muted mb-8">
        <Link to="/" className="hover:text-brand-accent transition-colors">Home</Link>
        <ChevronRight size={10} />
        {product.category ? (
          <>
            <Link to={`/shop/${product.category.slug}`} className="hover:text-brand-accent transition-colors">{product.category.name}</Link>
            <ChevronRight size={10} />
          </>
        ) : (
          <>
            <span className="text-brand-text-muted">Uncategorized</span>
            <ChevronRight size={10} />
          </>
        )}
        <span className="text-brand-text-primary font-bold">{product.name}</span>
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-20">
        {/* Left: Image Gallery */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative aspect-[4/5] bg-brand-surface-alt rounded-brand-xl overflow-hidden group">
            <AnimatePresence mode="wait">
              <motion.img
                key={`${selectedVariant?.id}-${activeImage}`}
                src={imgUrl(images[activeImage] || images[0], 1000)}
                srcSet={imgSrcSet(images[activeImage] || images[0], [600, 1000, 1400])}
                sizes="(max-width: 1024px) 100vw, 58vw"
                width={1000}
                height={1250}
                fetchPriority="high"
                alt={product.name}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4 }}
                className="w-full h-full object-cover"
              />
            </AnimatePresence>
            
            {/* Zoom Hint */}
            <div className="absolute bottom-4 left-4 bg-white/80 backdrop-blur-md px-3 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-widest flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
              <Plus size={12} /> Click to enlarge
            </div>
          </div>

          <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
            {images.length > 1 && images.map((img: string, i: number) => (
              <button
                key={i}
                onClick={() => setActiveImage(i)}
                className={cn(
                  "w-24 h-24 rounded-brand-md overflow-hidden border-2 transition-all flex-shrink-0",
                  activeImage === i ? "border-brand-accent scale-105" : "border-transparent opacity-60 hover:opacity-100"
                )}
              >
                <img src={imgUrl(img, 200)} alt={`${product.name} ${i + 1}`} width={96} height={96} loading="lazy" decoding="async" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        </div>

        {/* Right: Product Info */}
        <div className="lg:col-span-5 space-y-8">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-4">
              <Badge variant="primary">{product.category?.name || 'Uncategorized'}</Badge>
              {product.audience && <Badge variant="outline">{AUDIENCE_LABELS[product.audience as keyof typeof AUDIENCE_LABELS]}</Badge>}
            </div>
            {product.brand && (
              <Link
                to={`/shop?brand=${product.brand.slug}`}
                className="inline-block mb-2 text-xs font-black uppercase tracking-[0.2em] text-brand-accent hover:underline"
              >
                {product.brand.name}
              </Link>
            )}
            <h1 className="text-4xl md:text-5xl font-black font-display italic uppercase tracking-tighter mb-4">
              {product.name}
            </h1>
            
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1 text-brand-accent">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star key={i} size={16} fill={i < Math.floor(product.avgRating) ? "currentColor" : "none"} />
                ))}
              </div>
              <a
                href="#reviews"
                onClick={(e) => {
                  e.preventDefault();
                  setActiveTab('reviews');
                  document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="text-xs font-bold text-brand-text-secondary hover:text-brand-accent underline underline-offset-4 uppercase tracking-widest">
                {product.reviewCount} {product.reviewCount === 1 ? 'Review' : 'Reviews'}
              </a>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-4">
              <span className="text-4xl md:text-5xl font-black font-display italic tracking-tighter text-brand-text-primary">
                {!selectedVariant && range.max > range.min ? 'From ' : ''}₹{price.toLocaleString('en-IN')}
              </span>
              {mrp && mrp > price && (
                <div className="flex flex-col">
                  <span className="text-lg text-brand-text-secondary line-through font-bold">
                    MRP ₹{mrp.toLocaleString('en-IN')}
                  </span>
                  <span className="text-sm font-black text-emerald-500 italic">
                    {Math.round(((mrp - price) / mrp) * 100)}% OFF
                  </span>
                </div>
              )}
            </div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-text-muted opacity-60">Inclusive of all taxes</p>
          </div>

          <div className="space-y-6 pt-6 border-t border-brand-border">
            {/* Stock Indicator */}
            <div className="flex items-center gap-2">
              <div className={cn(
                "w-2 h-2 rounded-full",
                stock > 10 ? "bg-brand-success" : stock > 0 ? "bg-brand-warning animate-pulse" : "bg-brand-error"
              )} />
              <span className="text-xs font-bold uppercase tracking-widest">
                {stock > 10 ? "In Stock - Ready to Ship" : stock > 0 ? `Only ${stock} Left in Stock` : selectedVariant ? "This option is out of stock" : "Currently Out of Stock"}
              </span>
            </div>
            {formatBestBefore(selectedVariant?.expiryDate) && (
              <p className="text-xs font-bold text-brand-text-secondary -mt-3">
                Best before: <span className="text-brand-text-primary">{formatBestBefore(selectedVariant?.expiryDate)}</span>
                {selectedVariant?.batchNo && <span className="text-brand-text-muted"> • Batch {selectedVariant.batchNo}</span>}
              </p>
            )}

            {/* Size chart for products sold without a size choice (e.g. one-size items) */}
            {product.sizeChart && !optionFields.includes('size') && (
              <div className="flex flex-wrap items-center gap-4">
                <SizeGuide chart={product.sizeChart} fitNote={product.fitNote} />
                {product.fitNote && <p className="text-xs font-bold text-brand-text-secondary">Fit: {product.fitNote}</p>}
              </div>
            )}

            {/* Option selectors (size / colour / flavour / weight) */}
            {optionFields.map((field) => (
              <div key={field} className="space-y-3">
                <div className="flex justify-between items-center gap-4">
                  <span className="text-xs font-bold uppercase tracking-widest text-brand-text-muted">
                    {OPTION_LABELS[field]}
                    {selection[field] && <span className="text-brand-text-primary">: {selection[field]}</span>}
                  </span>
                  {field === 'size' && product.sizeChart && (
                    <SizeGuide chart={product.sizeChart} fitNote={product.fitNote} selectedSize={selection.size} onPick={pickSize} />
                  )}
                </div>
                {field === 'size' && product.fitNote && <p className="text-xs font-bold text-brand-text-secondary">Fit: {product.fitNote}</p>}
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={OPTION_LABELS[field]}>
                  {optionValues(variants, field).map((value) => {
                    const selected = selection[field] === value;
                    const available = isValueAvailable(variants, selection, field, value);
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => choose(field, value)}
                        title={available ? value : `${value} - out of stock`}
                        className={cn(
                          "min-w-12 h-12 px-4 flex items-center justify-center rounded-brand-md border-2 font-mono text-sm font-bold transition-all",
                          selected
                            ? "border-brand-accent bg-brand-accent text-white shadow-brand-md"
                            : "border-brand-border text-brand-text-secondary hover:border-brand-text-primary",
                          !available && "opacity-40 line-through"
                        )}
                      >
                        {value}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Quantity */}
            <div className="space-y-4">
              <span className="text-xs font-bold uppercase tracking-widest text-brand-text-muted">Quantity</span>
              <div className="flex items-center gap-4">
                <div className="flex items-center border-2 border-brand-border rounded-brand-md">
                  <button 
                    onClick={() => setQuantity(q => Math.max(1, q - 1))}
                    className="p-3 hover:bg-brand-surface-alt transition-colors"
                  >
                    <Minus size={16} />
                  </button>
                  <span className="w-12 text-center font-bold font-mono">{quantity}</span>
                  <button 
                    onClick={() => setQuantity(q => Math.min(maxQty, q + 1))}
                    disabled={quantity >= maxQty}
                    className="p-3 hover:bg-brand-surface-alt transition-colors"
                  >
                    <Plus size={16} />
                  </button>
                </div>
                
                <button 
                  onClick={toggleWishlist}
                  aria-label={inWishlist ? 'Remove from wishlist' : 'Add to wishlist'}
                  aria-pressed={inWishlist}
                  className={cn(
                    "p-3 rounded-brand-md border-2 transition-all",
                    inWishlist ? "bg-brand-accent border-brand-accent text-white" : "border-brand-border text-brand-text-secondary hover:text-brand-accent"
                  )}
                >
                  <Heart size={20} fill={inWishlist ? "currentColor" : "none"} />
                </button>
              </div>
            </div>

            {/* CTAs (out of stock: ask to be told when it's back instead) */}
            {outOfStock ? (
              <NotifyMe
                variantId={selectedVariant?.id}
                pickFirst={missingOption ? OPTION_LABELS[missingOption].toLowerCase() : undefined}
              />
            ) : (
            <div ref={setCtaEl} className="flex flex-col gap-3">
              <Button 
                onClick={handleAddToCart}
                size="xl" 
                fullWidth 
                className="group"
                disabled={product.stock === 0 || (!!selectedVariant && stock <= 0)}
              >
                <ShoppingCart className="mr-2 w-5 h-5" />
                Add to Cart
              </Button>
              <Button 
                onClick={handleBuyNow}
                variant="secondary" 
                size="xl" 
                fullWidth
                disabled={product.stock === 0 || (!!selectedVariant && stock <= 0)}
              >
                Buy Now
              </Button>
            </div>
            )}
          </div>

          <DeliveryCheck weightGrams={(product as any).weightGrams} />

          {/* Refills: how long one lasts, and that we'll remind them */}
          {(() => {
            const days = product.reorderDays ?? product.category?.reorderDays;
            return days ? (
              <p className="flex items-start gap-2 text-sm text-brand-text-secondary">
                <RefreshCw className="text-brand-accent shrink-0 mt-0.5" size={16} aria-hidden />
                <span>
                  One usually lasts about <b className="text-brand-text-primary">{days} days</b>. We'll email you a one-tap reorder link before it runs out.
                </span>
              </p>
            ) : null;
          })()}

          {/* Reward points this earns (when the store has points switched on) */}
          {pointsOn(price * quantity, rewardsCfg) > 0 && (
            <p className="flex items-start gap-2 text-sm text-brand-text-secondary">
              <Gift className="text-brand-accent shrink-0 mt-0.5" size={16} aria-hidden />
              <span>
                Earn <b className="text-brand-text-primary">{pointsOn(price * quantity, rewardsCfg)} points</b> (₹{pointsOn(price * quantity, rewardsCfg)}) on this, to use on your next order.
              </span>
            </p>
          )}

          {/* Highlights */}
          <div className="bg-brand-surface-alt p-6 rounded-brand-xl space-y-4">
            <div className="flex items-center gap-3 text-sm font-bold">
              <ShieldCheck className="text-brand-accent" size={20} />
              <span>100% genuine products, sourced from authorised distributors</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-bold">
              <Truck className="text-brand-accent" size={20} />
              <span>Free delivery on orders over ₹{BUSINESS.policy.freeShippingAbove}</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-bold">
              <RefreshCw className="text-brand-accent" size={20} />
              <span>
                <Link to="/returns" className="underline underline-offset-4">
                  {BUSINESS.policy.returnWindowDays}-day returns on shoes &amp; clothing
                </Link>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Combos and "Frequently bought together" */}
      <BoughtTogether product={product} selectedVariant={selectedVariant} />

      {/* Tabs Section */}
      <section id="reviews" className="mt-24 scroll-mt-28">
        <div role="tablist" className="flex items-center sm:justify-center gap-6 sm:gap-10 md:gap-16 border-b border-brand-border mb-12 overflow-x-auto no-scrollbar">
          {['description', 'specifications', 'reviews', 'questions'].map((tab) => (
            <button
              key={tab}
              role="tab"
              aria-selected={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={cn(
                "pb-4 text-xs font-black uppercase tracking-widest transition-all relative whitespace-nowrap shrink-0",
                activeTab === tab ? "text-brand-accent" : "text-brand-text-muted hover:text-brand-text-primary"
              )}
            >
              {tab === 'questions' ? 'Q&A' : tab}
              {activeTab === tab && (
                <motion.div 
                  layoutId="activeTab" 
                  className="absolute bottom-0 left-0 w-full h-1 bg-brand-accent" 
                />
              )}
            </button>
          ))}
        </div>

        <div className="max-w-4xl mx-auto">
          {activeTab === 'description' && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="prose prose-zinc max-w-none"
            >
              <p className="text-lg text-brand-text-secondary leading-relaxed">
                {product.description}
              </p>
            </motion.div>
          )}

          {activeTab === 'specifications' && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-6"
            >
              {selectedVariant?.sku && (
                <div className="flex justify-between items-center py-3 border-b border-brand-border">
                  <span className="text-xs font-bold uppercase tracking-widest text-brand-text-muted">SKU</span>
                  <span className="text-sm font-bold font-mono">{selectedVariant.sku}</span>
                </div>
              )}
              {product.brand && (
                <div className="flex justify-between items-center py-3 border-b border-brand-border">
                  <span className="text-xs font-bold uppercase tracking-widest text-brand-text-muted">Brand</span>
                  <span className="text-sm font-bold">{product.brand.name}</span>
                </div>
              )}
              {selectedVariant && variantLabel(selectedVariant) && (
                <div className="flex justify-between items-center py-3 border-b border-brand-border">
                  <span className="text-xs font-bold uppercase tracking-widest text-brand-text-muted">Selected</span>
                  <span className="text-sm font-bold">{variantLabel(selectedVariant)}</span>
                </div>
              )}
              {Object.entries(product.specs || {}).map(([key, val]: any) => (
                <div key={key} className="flex justify-between items-center py-3 border-b border-brand-border">
                  <span className="text-xs font-bold uppercase tracking-widest text-brand-text-muted">{key}</span>
                  <span className="text-sm font-bold text-right">{val}</span>
                </div>
              ))}
            </motion.div>
          )}

          {activeTab === 'reviews' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <ProductReviews productId={product.id} productSlug={product.slug} avgRating={product.avgRating} reviewCount={product.reviewCount} />
            </motion.div>
          )}

          {activeTab === 'questions' && (
            <motion.div id="questions" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <ProductQuestions productId={product.id} />
            </motion.div>
          )}
        </div>
      </section>

      {/* Related Products */}
      {relatedProducts && relatedProducts.length > 0 && (
        <section className="mt-24">
          <div className="flex items-end justify-between mb-12">
            <h2 className="text-3xl font-black font-display italic uppercase tracking-tighter">You Might Also Like</h2>
            {product.category && (
              <Link to={`/shop/${product.category.slug}`} className="text-xs font-black uppercase tracking-widest text-brand-accent hover:underline">View More</Link>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {relatedProducts.map((p: any) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}

      <RecentlyViewed excludeId={product.id} />

      {/* Sticky buy bar (phones only) */}
      <AnimatePresence>
        {!outOfStock && !ctaVisible && (
          <motion.div
            initial={{ y: 100 }}
            animate={{ y: 0 }}
            exit={{ y: 100 }}
            transition={{ type: 'spring', damping: 26, stiffness: 260 }}
            className="lg:hidden fixed bottom-0 inset-x-0 z-[900] bg-white/95 backdrop-blur border-t border-brand-border px-4 py-3 flex items-center gap-3"
            style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
          >
            <div className="min-w-0 flex-1">
              <p className="text-xs text-brand-text-muted truncate">{selectedVariant ? variantLabel(selectedVariant) || product.name : product.name}</p>
              <p className="font-black text-lg">₹{price.toLocaleString('en-IN')}</p>
            </div>
            <Button onClick={handleAddToCart} size="lg" className="shrink-0">
              <ShoppingCart className="mr-2 w-4 h-4" /> Add to Cart
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ProductDetail;
