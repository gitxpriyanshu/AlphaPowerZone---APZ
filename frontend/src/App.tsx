import React, { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { ToastProvider } from './context/ToastContext';
import Spinner from '@components/ui/Spinner';

// Layouts
import PageWrapper from '@components/layout/PageWrapper';

// Lazy Loaded Pages
const Home = lazy(() => import('@pages/Home'));
const Shop = lazy(() => import('@pages/Shop'));
const ProductDetail = lazy(() => import('@pages/ProductDetail'));
const Cart = lazy(() => import('@pages/Cart'));
const Checkout = lazy(() => import('@pages/Checkout'));
const OrderConfirmation = lazy(() => import('@pages/OrderConfirmation'));
const CodConfirm = lazy(() => import('@pages/CodConfirm'));
const Profile = lazy(() => import('@pages/Profile'));
const Wishlist = lazy(() => import('@pages/Wishlist'));
const FitnessAI = lazy(() => import('@pages/FitnessAI'));
const ProgressTracker = lazy(() => import('@pages/ProgressTracker'));
const TrackOrderEntry = lazy(() => import('@pages/TrackOrderEntry'));
const OrderTracking = lazy(() => import('@pages/OrderTracking'));
const Login = lazy(() => import('@pages/auth/Login'));
const Register = lazy(() => import('@pages/auth/Register'));
const ForgotPassword = lazy(() => import('@pages/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('@pages/auth/ResetPassword'));
const LegalPage = lazy(() => import('@pages/legal/LegalPage'));
const NotFound = lazy(() => import('@pages/NotFound'));
const Unsubscribe = lazy(() => import('@pages/Unsubscribe'));
const Reorder = lazy(() => import('@pages/Reorder'));
const GiftCards = lazy(() => import('@pages/GiftCards'));

// Admin Pages (Lazy)
const OwnerLogin = lazy(() => import('@pages/OwnerLogin'));
const OwnerDashboard = lazy(() => import('@pages/OwnerDashboard'));

// Stores & Hooks
import { useAuthStore } from '@store/authStore';
import { useOwnerStore } from '@store/ownerStore';
import { AuthProvider } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { CartSync } from '@hooks/useCartSync';
import { ReferralCapture } from '@hooks/useRewards';
import { reportError } from './utils/monitoring';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 10,   // 10 minutes
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});

/**
 * Protected Route Component
 */
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" replace />;
};

/**
 * Owner/Admin Route Component
 */
const OwnerRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isAuthenticated = useOwnerStore((state) => state.isAuthenticated);
  return isAuthenticated ? <>{children}</> : <Navigate to="/owner/login" replace />;
};

/**
 * Basic Error Boundary to catch runtime crashes
 */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean, error: any }> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    // After a new deploy, an open tab may ask for page files that no longer exist.
    // Reload once to pick up the new version instead of showing the error screen.
    const msg = String(error?.message || '');
    if (/dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk/i.test(msg)
      && !sessionStorage.getItem('apz-chunk-reload')) {
      sessionStorage.setItem('apz-chunk-reload', '1');
      window.location.reload();
      return;
    }
    console.error("APP CRASH DETECTED:", error, errorInfo);
    reportError(error, { componentStack: errorInfo?.componentStack, page: window.location.pathname });
  }

  render() {
    if (this.state.hasError) {
      // Technical details only in development; customers see a friendly message.
      const showDetails = import.meta.env.DEV;
      return (
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
          <div style={{ maxWidth: 420, textAlign: 'center' }}>
            <h2 style={{ margin: '0 0 8px 0', fontSize: 22 }}>Something went wrong</h2>
            <p style={{ color: '#555', margin: '0 0 20px 0' }}>Please reload the page. If this keeps happening, contact our support team.</p>
            {showDetails && (
              <pre style={{ fontSize: '12px', background: '#fee2e2', padding: '10px', overflow: 'auto', textAlign: 'left' }}>
                {this.state.error?.message}{'\n'}{this.state.error?.stack}
              </pre>
            )}
            <button onClick={() => window.location.reload()} style={{ padding: '10px 20px', background: '#111', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <HelmetProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <DataProvider>
              <Router>
                <ToastProvider>
                  <CartSync />
                  <ReferralCapture />
                  <Suspense fallback={
                  <div className="h-screen w-full flex items-center justify-center bg-brand-background">
                    <Spinner size="lg" />
                  </div>
                }>
                  <PageWrapper>
                    <Routes>
                      <Route path="/" element={<Home />} />
                      <Route path="/home" element={<Home />} />
                      <Route path="/shop" element={<Shop />} />
                      <Route path="/shop/:category" element={<Shop />} />
                      <Route path="/product/:slug" element={<ProductDetail />} />
                      <Route path="/login" element={<Login />} />
                      <Route path="/register" element={<Register />} />
                      <Route path="/forgot-password" element={<ForgotPassword />} />
                      <Route path="/reset-password" element={<ResetPassword />} />

                      {/* Public Browsing Routes (localStorage-based, no login needed) */}
                      <Route path="/cart" element={<Cart />} />
                      <Route path="/wishlist" element={<Wishlist />} />
                      <Route path="/track-order" element={<TrackOrderEntry />} />
                      <Route path="/cod-confirm/:id" element={<CodConfirm />} />
                      <Route path="/unsubscribe" element={<Unsubscribe />} />
                      <Route path="/reorder" element={<Reorder />} />
                      <Route path="/gift-cards" element={<GiftCards />} />
                      <Route path="/orders/:id/tracking" element={<OrderTracking />} />

                      {/* Protected User Routes (login required) */}
                      <Route path="/checkout" element={<ProtectedRoute><Checkout /></ProtectedRoute>} />
                      <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
                      <Route path="/fitness" element={<ProtectedRoute><FitnessAI /></ProtectedRoute>} />
                      <Route path="/tracker" element={<ProtectedRoute><ProgressTracker /></ProtectedRoute>} />
                      <Route path="/orders/confirmation" element={<ProtectedRoute><OrderConfirmation /></ProtectedRoute>} />

                      {/* Owner & Admin Routes */}
                      <Route path="/owner/login" element={<OwnerLogin />} />
                      <Route path="/owner/dashboard" element={<OwnerRoute><OwnerDashboard /></OwnerRoute>} />
                      
                      {/* The old /admin screens were replaced by the owner dashboard */}
                      <Route path="/admin/*" element={<Navigate to="/owner/dashboard" replace />} />

                      {/* Company & policy pages (required for Razorpay live mode and e-commerce rules) */}
                      <Route path="/about" element={<LegalPage />} />
                      <Route path="/contact" element={<LegalPage />} />
                      <Route path="/terms" element={<LegalPage />} />
                      <Route path="/privacy" element={<LegalPage />} />
                      <Route path="/refund-policy" element={<LegalPage />} />
                      <Route path="/returns" element={<LegalPage />} />
                      <Route path="/shipping" element={<LegalPage />} />

                      {/* Fallback */}
                      <Route path="*" element={<NotFound />} />
                    </Routes>
                  </PageWrapper>
                </Suspense>
                </ToastProvider>
              </Router>
            </DataProvider>
          </AuthProvider>
        </QueryClientProvider>
      </HelmetProvider>
    </ErrorBoundary>
  );
};

export default App;
