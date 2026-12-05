import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  FiBox, 
  FiLayers, 
  FiTrendingUp, 
  FiPlus, 
  FiSearch, 
  FiFilter,
  FiLogOut,
  FiMenu,
  FiX,
  FiGrid,
  FiSettings,
  FiShoppingBag,
  FiUsers,
  FiArrowRight,
  FiActivity,
  FiMail,
  FiPhone,
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiShield,
  FiMapPin,
  FiAward,
  FiImage,
  FiType,
  FiTag,
  FiInfo,
  FiBookOpen,
  FiUpload,
  FiLink,
  FiPercent,
  FiShoppingCart,
  FiRefreshCw,
  FiPackage,
  FiEdit3,
  FiTrash2,
  FiDownload, FiFileText } from 'react-icons/fi';
import { FaIndianRupeeSign } from "react-icons/fa6";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useNavigate, Link } from 'react-router-dom';
import axiosInstance from '../config/axiosInstance';
import Spinner from '../components/ui/Spinner';
import toast from 'react-hot-toast';
import ProductFormModal from '../components/admin/ProductFormModal';
import BrandManager from '../components/admin/BrandManager';
import { openInvoice } from '../utils/invoice';
import ShippingPanel from '../components/admin/ShippingPanel';
import OrderRefundBox from '../components/admin/OrderRefundBox';
import CouponManager from '../components/admin/CouponManager';
import ReturnsManager from '../components/admin/ReturnsManager';
import StaffManager from '../components/admin/StaffManager';
import ActivityLog from '../components/admin/ActivityLog';
import CartRecoveryCard from '../components/admin/CartRecoveryCard';
import ExpiryWatchCard from '../components/admin/ExpiryWatchCard';
import StockAlertsCard from '../components/admin/StockAlertsCard';
import GstReport from '../components/admin/GstReport';
import BulkUploadModal, { downloadCatalogCsv } from '../components/admin/BulkUploadModal';
import { toCsv, saveFile, istDate } from '../utils/csv';
import ChangePasswordModal from '../components/admin/ChangePasswordModal';
import { useOwnerStore, type Permission } from '../store/ownerStore';
import type { Brand } from '../types/product';
import { cn } from '../utils/cn';

const OwnerDashboard = () => {
  const [revenueData, setRevenueData] = useState<any[]>([]);
  const { logout } = useAuth();
  const { refreshGlobalData } = useData();
  const navigate = useNavigate();
  // Role-aware dashboard: tabs and actions follow the logged-in staff member's permissions
  // (the server enforces the same rules on every request).
  const { owner: admin, can, updateOwner } = useOwnerStore();
  const [activeTab, setActiveTab] = useState(() => (useOwnerStore.getState().can('reports') ? 'overview' : 'orders'));
  const [changingPassword, setChangingPassword] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  
  const [metrics, setMetrics] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);
  const [isAddProductModalOpen, setIsAddProductModalOpen] = useState(false);
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  // Bumped after product saves so the expiry list reloads.
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [isAddCategoryModalOpen, setIsAddCategoryModalOpen] = useState(false);
  const [isEditingCategory, setIsEditingCategory] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryToDelete, setCategoryToDelete] = useState<any>(null);
  const [productsToReassign, setProductsToReassign] = useState<any[]>([]);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string | null>(null);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [orderNotifications, setOrderNotifications] = useState(true);
  const [orderSort, setOrderSort] = useState('newest');
  const [orderStatusFilter, setOrderStatusFilter] = useState('ALL');
  const [globalSearch, setGlobalSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  
  const [imageMethod, setImageMethod] = useState<'url' | 'upload'>('url');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [newCategory, setNewCategory] = useState({
    name: '',
    description: '',
    image: '',
    parentId: ''
  });

  useEffect(() => {
    // Refresh role/permissions (an owner may have changed them since this login).
    axiosInstance.get('/owners/me').then((r) => updateOwner(r.data.data)).catch(() => {});
    fetchInitialData();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (admin?.mustChangePassword) return;
    if (activeTab === 'customers') fetchCustomers();
    if (activeTab === 'orders') fetchOrders();
    if (activeTab === 'products') fetchProducts();
    if (activeTab === 'categories') fetchCategories();
    if (activeTab === 'products' || activeTab === 'brands') fetchBrands();
  }, [activeTab, admin?.mustChangePassword]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchInitialData = async () => {
    // Nothing loads until a temporary password is replaced (the server refuses anyway).
    if (useOwnerStore.getState().owner?.mustChangePassword) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const reports = can('reports');
      const [overviewRes, productsRes, categoriesRes, revenueRes] = await Promise.all([
        reports ? axiosInstance.get('/analytics/overview') : Promise.resolve({ data: { data: null } }),
        axiosInstance.get('/products?limit=10'),
        axiosInstance.get('/products/categories'),
        reports ? axiosInstance.get('/analytics/revenue?period=7d') : Promise.resolve({ data: { data: [] } }),
      ]);
      
      const m = overviewRes.data.data;
      if (m) setMetrics(m);
      setProducts(productsRes.data.data.products || []);
      setCategories(categoriesRes.data.data);
      
      // Map revenue data for chart
      const chartPoints = revenueRes.data.data.map((point: any) => ({
        name: new Date(point.date).toLocaleDateString('en-IN', { weekday: 'short' }).toUpperCase(),
        value: point.revenue,
        fullDate: point.date
      }));
      setRevenueData(chartPoints);
    } catch (err) {
      toast.error('Could not load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  const fetchProducts = async () => {
    try {
      const res = await axiosInstance.get('/products?limit=500&admin=true');
      setProducts(res.data.data.products || []);
    } catch (err) {
      console.error("Products fetch error:", err);
    }
  };

  const fetchBrands = async () => {
    try {
      const res = await axiosInstance.get('/products/brands');
      setBrands(res.data.data || []);
    } catch (err) {
      console.error('Brands fetch error:', err);
    }
  };

  const fetchCategories = async () => {
    try {
      const res = await axiosInstance.get('/products/categories');
      setCategories(res.data.data);
    } catch (err) {
      console.error("Categories fetch error:", err);
    }
  };

  const fetchCustomers = async () => {
    try {
      const res = await axiosInstance.get('/analytics/customers');
      setCustomers(res.data.data);
    } catch (err) {
      console.error("Customer fetch error:", err);
    }
  };

  const fetchOrders = async () => {
    try {
      const res = await axiosInstance.get('/analytics/all-orders');
      setOrders(res.data.data);
      // If an order is selected, update it in the selectedOrder state too
      if (selectedOrder) {
        const updated = res.data.data.find((o: any) => o.id === selectedOrder.id);
        if (updated) setSelectedOrder(updated);
      }
    } catch (err) {
      console.error("Order fetch error:", err);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, newStatus: string) => {
    const loadId = toast.loading('Updating Operational Status...');
    try {
      await axiosInstance.patch(`/orders/${orderId}/status`, { status: newStatus });
      toast.success('Status Synchronized', { id: loadId });
      fetchOrders();
    } catch (err) {
      toast.error((err as any)?.response?.data?.message || 'Could not update the status', { id: loadId });
    }
  };

  /** Category photos go to Cloudinary; only the CDN link is saved. */
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'product' | 'category') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || type !== 'category') return;
    const loadId = toast.loading('Uploading image...');
    try {
      const form = new FormData();
      form.append('image', file);
      form.append('folder', 'categories');
      const { data } = await axiosInstance.post('/uploads/image', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setNewCategory((prev) => ({ ...prev, image: data.data.url }));
      toast.success('Image uploaded', { id: loadId });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Upload failed. Paste an image link instead.', { id: loadId });
    }
  };

  const [isEditing, setIsEditing] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const visibleOrders = () =>
    orders
      .filter((order) => {
        const matchesStatus = orderStatusFilter === 'ALL' || order.status === orderStatusFilter;
        const q = globalSearch.toLowerCase();
        const matchesSearch = !q || order.id.toLowerCase().includes(q) || order.user?.name?.toLowerCase().includes(q);
        return matchesStatus && matchesSearch;
      })
      .sort((a, b) => {
        if (orderSort === 'newest') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        if (orderSort === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (orderSort === 'highest') return (b.total || 0) - (a.total || 0);
        if (orderSort === 'lowest') return (a.total || 0) - (b.total || 0);
        return 0;
      });

  /** The orders on screen (same filter and sort) as a spreadsheet, one row per order. */
  const exportOrdersCsv = () => {
    const list = visibleOrders();
    if (!list.length) return toast.error('No orders to export');
    const ist = (d?: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '');
    const rows: unknown[][] = [[
      'Order ID', 'Invoice', 'Date', 'Status', 'Payment', 'Payment status', 'Customer', 'Phone', 'Email',
      'City', 'State', 'Pincode', 'Items', 'Units', 'Subtotal', 'Discount', 'Coupon', 'Shipping', 'Total', 'Courier', 'AWB', 'Delivered',
    ]];
    for (const o of list) {
      const items = (o.items || []) as any[];
      rows.push([
        o.id, o.invoiceNumber || '', ist(o.createdAt), o.status, o.paymentMethod, o.paymentStatus,
        o.address?.name || o.user?.name || '', o.address?.phone || o.user?.phone || '', o.user?.email || '',
        o.address?.city || '', o.address?.state || '', o.address?.pincode || '',
        items.map((i) => `${i.product?.name || 'Item'}${i.variantLabel ? ` (${i.variantLabel})` : ''} x${i.qty}`).join('; '),
        items.reduce((n, i) => n + (i.qty || 0), 0),
        o.subtotal, o.discount || 0, o.couponCode || '', o.shipping || 0, o.total, o.courierName || '', o.awbCode || '', ist(o.deliveredAt),
      ]);
    }
    saveFile(toCsv(rows), `apz-orders-${orderStatusFilter.toLowerCase()}-${istDate()}.csv`);
    toast.success(`${list.length} orders exported`);
  };

  const handleEditClick = (product: any) => {
    setEditId(product.id);
    setIsEditing(true);
    setIsAddProductModalOpen(true);
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const loadId = toast.loading(isEditingCategory ? 'Updating Category Node...' : 'Registering Category Node...');
    try {
      if (isEditingCategory && editingCategoryId) {
        await axiosInstance.put(`/products/categories/${editingCategoryId}`, { ...newCategory, parentId: newCategory.parentId || null });
        toast.success('Category Updated Successfully', { id: loadId });
      } else {
        await axiosInstance.post('/products/categories', { ...newCategory, parentId: newCategory.parentId || null });
        toast.success('Category Operational', { id: loadId });
      }
      setIsAddCategoryModalOpen(false);
      setIsEditingCategory(false);
      setEditingCategoryId(null);
      fetchCategories();
      setNewCategory({ name: '', description: '', image: '', parentId: '' });
    } catch (err) {
      toast.error((err as any)?.response?.data?.message || (isEditingCategory ? 'Could not update category' : 'Could not create category'), { id: loadId });
    }
  };

  const handleEditCategoryClick = (cat: any) => {
    setIsEditingCategory(true);
    setEditingCategoryId(cat.id);
    setNewCategory({
      name: cat.name,
      description: cat.description || '',
      image: cat.image || '',
      parentId: cat.parentId || ''
    });
    setIsAddCategoryModalOpen(true);
  };

  const executeDeleteCategory = async (categoryId: string) => {
    const loadId = toast.loading('Deactivating Category Node...');
    try {
      await axiosInstance.delete(`/products/categories/${categoryId}`);
      toast.success('Category Deactivated', { id: loadId });
      fetchCategories();
      fetchProducts();
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Protocol Error: Category Deactivation Failed';
      toast.error(msg, { id: loadId });
    }
  };

  const handleDeleteCategoryClick = async (cat: any) => {
    const linkedProducts = products.filter(p => p.categoryId === cat.id);
    if (linkedProducts.length > 0) {
      setCategoryToDelete(cat);
      setProductsToReassign(linkedProducts.map(p => ({
        id: p.id,
        name: p.name,
        images: p.images,
        categoryId: null
      })));
    } else {
      if (window.confirm(`Are you sure you want to delete category "${cat.name}"? This operation cannot be undone.`)) {
        await executeDeleteCategory(cat.id);
      }
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!categoryToDelete) return;
    const loadId = toast.loading('Executing Reassignments & Deleting Category...');
    try {
      const reassignments = productsToReassign.map(p => ({
        productId: p.id,
        categoryId: p.categoryId
      }));
      await axiosInstance.put('/products/reassign-products', { reassignments });
      await axiosInstance.delete(`/products/categories/${categoryToDelete.id}`);
      toast.success('Category Decommissioned Successfully', { id: loadId });
      setCategoryToDelete(null);
      setProductsToReassign([]);
      fetchCategories();
      fetchProducts();
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Protocol Error: Decommissioning Failed';
      toast.error(msg, { id: loadId });
    }
  };

  const handleLogout = async () => { await logout(); navigate('/owner/login'); };

  if (loading && !metrics) return (<div className="h-screen w-full flex items-center justify-center bg-brand-background"><Spinner size="lg" /></div>);

  const stats = [
    { id: 1, label: 'Total Products', value: metrics?.totalProducts || '0', icon: FiBox, color: 'text-blue-500', bg: 'bg-blue-500/10' },
    { id: 2, label: 'Active Users', value: metrics?.totalUsers || '0', icon: FiUsers, color: 'text-purple-500', bg: 'bg-purple-500/10' },
    { id: 3, label: 'Taxonomy Nodes', value: categories.length.toString(), icon: FiLayers, color: 'text-brand-accent', bg: 'bg-brand-accent/10' },
    { id: 4, label: 'Fulfillment Queue', value: orders.filter(o => o.status === 'PENDING').length.toString(), icon: FiClock, color: 'text-orange-500', bg: 'bg-orange-500/10' },
    { id: 5, label: 'Successful Missions', value: orders.filter(o => o.status === 'DELIVERED').length.toString(), icon: FiCheckCircle, color: 'text-emerald-500', bg: 'bg-emerald-500/10' },
    { id: 6, label: 'Total Revenue', value: `₹${(metrics?.totalRevenue || 0).toLocaleString()}`, icon: FaIndianRupeeSign, color: 'text-emerald-500', bg: 'bg-emerald-500/10' },
    { id: 8, label: 'Total Profit', value: `₹${(metrics?.totalProfit || 0).toLocaleString()}`, icon: FiActivity, color: 'text-blue-400', bg: 'bg-blue-400/10' },
    { id: 7, label: 'Total Orders', value: metrics?.totalOrders || '0', icon: FiShoppingBag, color: 'text-brand-accent', bg: 'bg-brand-accent/10' },
  ];

  const allNavItems: { id: string; label: string; icon: any; perm: Permission }[] = [
    { id: 'overview', label: 'Overview', icon: FiGrid, perm: 'reports' },
    { id: 'products', label: 'Products', icon: FiBox, perm: 'catalog' },
    { id: 'categories', label: 'Categories', icon: FiLayers, perm: 'catalog' },
    { id: 'brands', label: 'Brands', icon: FiTag, perm: 'catalog' },
    { id: 'orders', label: 'Orders', icon: FiShoppingBag, perm: 'orders' },
    { id: 'returns', label: 'Returns', icon: FiRefreshCw, perm: 'returns' },
    { id: 'coupons', label: 'Coupons', icon: FiPercent, perm: 'coupons' },
    { id: 'customers', label: 'Customers', icon: FiUsers, perm: 'customers' },
    { id: 'gst', label: 'GST Report', icon: FiFileText, perm: 'reports' },
    { id: 'staff', label: 'Staff', icon: FiUsers, perm: 'staff' },
    { id: 'activity', label: 'Activity', icon: FiActivity, perm: 'staff' },
    { id: 'settings', label: 'Settings', icon: FiSettings, perm: 'staff' },
  ];
  const navItems = allNavItems.filter((i) => can(i.perm));

  // Shared by the desktop sidebar (lg+) and the mobile drawer (below lg).
  const renderSidebarContent = (showLabels: boolean, onNavigate?: () => void) => (
    <div className="flex flex-col h-full py-8">
      <div className="px-6 mb-12 flex items-center gap-4"><div className="w-10 h-10 bg-brand-accent rounded-brand-lg flex items-center justify-center shadow-brand-lg shadow-brand-accent/20"><span className="font-black italic text-brand-background text-xl">APZ</span></div>{showLabels && <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="font-black italic uppercase tracking-tighter text-xl">Owner Portal</motion.span>}</div>
      <nav className="flex-1 px-4 space-y-2 overflow-y-auto">{navItems.map((item) => (<button key={item.id} onClick={() => { setActiveTab(item.id); onNavigate?.(); }} className={`w-full flex items-center gap-4 px-4 py-3.5 rounded-brand-xl transition-all duration-300 ${activeTab === item.id ? 'bg-brand-accent text-brand-background font-black shadow-brand-lg shadow-brand-accent/10' : 'text-brand-text-muted hover:bg-brand-surface-alt hover:text-brand-text-primary'}`}><item.icon className="w-5 h-5 flex-shrink-0" />{showLabels && <span className="text-xs uppercase tracking-widest font-black">{item.label}</span>}</button>))} </nav>
      <div className="px-4 pt-4 border-t border-brand-border">{showLabels && admin && (<div className="px-4 pb-3"><p className="text-xs font-black truncate">{admin.name}</p><p className="text-[10px] font-black uppercase tracking-widest text-brand-accent">{admin.roleLabel || 'Owner'}</p><button onClick={() => setChangingPassword(true)} className="mt-1 text-[10px] font-bold text-brand-text-muted underline">Change password</button></div>)}<button onClick={handleLogout} className="w-full flex items-center gap-4 px-4 py-3.5 rounded-brand-xl text-brand-error hover:bg-brand-error/10 transition-all duration-300"><FiLogOut className="w-5 h-5" />{showLabels && <span className="text-xs uppercase tracking-widest font-black">Log Out</span>}</button></div>
    </div>
  );

  return (
    <div className="min-h-screen bg-brand-background text-brand-text-primary flex font-sans selection:bg-brand-accent selection:text-brand-background">
      {(admin?.mustChangePassword || changingPassword) && (
        <ChangePasswordModal
          forced={!!admin?.mustChangePassword}
          onClose={() => setChangingPassword(false)}
          onDone={() => {
            updateOwner({ mustChangePassword: false });
            setChangingPassword(false);
            fetchInitialData();
          }}
        />
      )}
      <motion.aside initial={false} animate={{ width: isSidebarOpen ? '280px' : '80px' }} className="fixed left-0 top-0 h-full bg-brand-surface-alt/50 backdrop-blur-2xl border-r border-brand-border z-50 overflow-hidden hidden lg:block">
        {renderSidebarContent(isSidebarOpen)}
      </motion.aside>

      {/* Mobile / tablet navigation drawer */}
      <AnimatePresence>
        {isMobileNavOpen && (
          <div className="fixed inset-0 z-[90] lg:hidden">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setIsMobileNavOpen(false)} className="absolute inset-0 bg-brand-background/80 backdrop-blur-sm" />
            <motion.aside initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'tween', duration: 0.25 }} className="absolute left-0 top-0 h-full w-[280px] max-w-[85vw] bg-brand-surface-alt border-r border-brand-border shadow-brand-2xl">
              <button onClick={() => setIsMobileNavOpen(false)} aria-label="Close menu" className="absolute top-8 right-4 w-10 h-10 flex items-center justify-center rounded-full text-brand-text-muted hover:text-brand-accent hover:bg-brand-background/50 transition-all"><FiX className="w-5 h-5" /></button>
              {renderSidebarContent(true, () => setIsMobileNavOpen(false))}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <main className={cn('flex-1 min-w-0 transition-all duration-300 min-h-screen pb-20', isSidebarOpen ? 'lg:ml-[280px]' : 'lg:ml-[80px]')}>
        <header className="sticky top-0 z-40 w-full h-16 sm:h-20 bg-brand-background/80 backdrop-blur-xl border-b border-brand-border px-4 sm:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setIsMobileNavOpen(true)} aria-label="Open menu" className="lg:hidden flex-shrink-0 w-10 h-10 flex items-center justify-center rounded-brand-xl border border-brand-border bg-brand-surface-alt/50 text-brand-text-primary hover:border-brand-accent hover:text-brand-accent transition-all"><FiMenu className="w-5 h-5" /></button>
            <div className="min-w-0"><h2 className="text-lg sm:text-2xl font-black italic uppercase tracking-tighter truncate">{activeTab === 'overview' ? 'Command Center' : activeTab.toUpperCase()}</h2><p className="text-[10px] uppercase tracking-[0.3em] text-brand-text-muted font-black truncate hidden sm:block">System Administrator Access • {new Date().toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p></div>
          </div>
          <div className="flex items-center gap-3 sm:gap-6 flex-shrink-0">
            <div className="relative hidden sm:block">
              <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-text-muted w-4 h-4" />
              <input 
                type="text" 
                placeholder="GLOBAL SEARCH..." 
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                className="bg-brand-surface-alt/50 border border-brand-border rounded-full py-2.5 pl-12 pr-6 text-[10px] font-black uppercase tracking-widest focus:border-brand-accent outline-none w-44 md:w-64 transition-all" 
              />
            </div>
            <div className="flex items-center gap-3 bg-brand-surface-alt/50 border border-brand-border rounded-full px-4 py-1.5 shadow-brand-sm">
              <div className="w-8 h-8 rounded-full bg-brand-accent/20 border border-brand-accent/30 flex items-center justify-center"><span className="text-brand-accent font-black text-xs">A</span></div>
              <div className="hidden lg:block"><p className="text-[10px] font-black uppercase leading-none text-brand-text-primary">{admin?.name || 'Administrator'}</p><p className="text-[9px] font-black uppercase text-brand-accent leading-none mt-1">{admin?.roleLabel || 'Owner'}</p></div>
            </div>
          </div>
        </header>

        <div className="p-4 sm:p-8 max-w-7xl mx-auto">
          <AnimatePresence mode="wait">
            {activeTab === 'overview' && (
              <motion.div key="overview" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className="space-y-8">
                {/* Primary Stats Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  {stats.map((stat) => (
                    <div key={stat.id} className="bg-brand-surface-alt/30 border border-brand-border p-6 rounded-brand-3xl backdrop-blur-xl group hover:border-brand-accent/30 transition-all duration-500">
                      <div className="flex items-start justify-between mb-4">
                        <div className={`p-3 rounded-brand-xl ${stat.bg} ${stat.color}`}>
                          <stat.icon className="w-6 h-6" />
                        </div>
                        <div className="bg-emerald-500/10 text-emerald-500 text-[9px] font-black px-2 py-1 rounded-full uppercase tracking-widest">Live Sync</div>
                      </div>
                      <h3 className="text-brand-text-muted text-[10px] font-black uppercase tracking-widest mb-1">{stat.label}</h3>
                      <p className="text-3xl font-black italic tracking-tighter text-brand-text-primary">{stat.value}</p>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                  {/* Sales Chart Section */}
                  <div className="lg:col-span-2 bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                    <div className="flex items-center justify-between gap-3 mb-6 sm:mb-8">
                      <div>
                        <h3 className="text-lg font-black italic uppercase tracking-tight">Tactical Sales Performance</h3>
                        <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">7-Day Revenue Analysis</p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <div className="w-2 h-2 bg-brand-accent rounded-full animate-pulse" />
                        <span className="text-[8px] font-black uppercase text-brand-accent whitespace-nowrap">Real-time Stream</span>
                      </div>
                    </div>
                    <div className="h-[240px] sm:h-[300px] w-full -ml-2 sm:ml-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={revenueData}>
                          <defs>
                            <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#C6A667" stopOpacity={0.3}/>
                              <stop offset="95%" stopColor="#C6A667" stopOpacity={0}/>
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ffffff10" />
                          <XAxis dataKey="name" stroke="#ffffff40" fontSize={10} fontWeight="900" />
                          <YAxis stroke="#ffffff40" fontSize={10} fontWeight="900" />
                          <Tooltip 
                            contentStyle={{ backgroundColor: '#151515', border: '1px solid #ffffff10', borderRadius: '12px' }}
                            itemStyle={{ color: '#C6A667', fontSize: '10px', fontWeight: '900' }}
                          />
                          <Area type="monotone" dataKey="value" stroke="#C6A667" strokeWidth={3} fillOpacity={1} fill="url(#colorValue)" />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Inventory Health Radar */}
                  <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                    <div className="flex items-center justify-between mb-8">
                      <h3 className="text-sm font-black italic uppercase tracking-tight">Inventory Health Radar</h3>
                      <FiActivity className="text-brand-error animate-pulse" />
                    </div>
                    <div className="space-y-4">
                      {products.filter(p => p.stock <= 10).length > 0 ? (
                        products.filter(p => p.stock <= 10).slice(0, 4).map(product => (
                          <div key={product.id} className="p-4 bg-brand-error/5 border border-brand-error/10 rounded-brand-2xl">
                            <div className="flex justify-between items-center mb-2">
                              <p className="text-[10px] font-black uppercase text-brand-text-primary truncate max-w-[120px]">{product.name}</p>
                              <span className="text-[9px] font-black text-brand-error uppercase tracking-tighter">CRITICAL</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1 bg-brand-error/20 rounded-full overflow-hidden">
                                <div className="h-full bg-brand-error" style={{ width: `${(product.stock / 10) * 100}%` }} />
                              </div>
                              <span className="text-[10px] font-black text-brand-text-primary">{product.stock} UNITS</span>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="text-center py-8">
                          <FiCheckCircle className="w-8 h-8 text-emerald-500 mx-auto mb-3 opacity-20" />
                          <p className="text-[10px] font-black uppercase text-brand-text-muted">All Stock Levels Normal</p>
                        </div>
                      )}
                    </div>
                    <button onClick={() => setActiveTab('products')} className="w-full mt-6 py-3 border border-brand-border rounded-brand-xl text-[9px] font-black uppercase tracking-widest text-brand-text-muted hover:border-brand-accent hover:text-brand-accent transition-all">Full Inventory Audit</button>
                  </div>
                </div>

                <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                  <div className="flex items-center justify-between mb-8">
                    <h3 className="text-lg font-black italic uppercase tracking-tight">Recent Inventory</h3>
                    <button onClick={() => setActiveTab('products')} className="text-[10px] font-black uppercase tracking-widest text-brand-accent hover:underline decoration-2 underline-offset-4">View All</button>
                  </div>
                  <div className="space-y-4">
                    {products.slice(0, 5).map((product) => (
                      <div key={product.id} className="flex items-center justify-between gap-3 p-3 sm:p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl hover:border-brand-accent/20 transition-all">
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                          <div className="w-10 h-10 flex-shrink-0 bg-brand-surface-alt rounded-brand-lg overflow-hidden border border-brand-border">
                            <img src={product.images?.[0] || '/placeholder.png'} className="w-full h-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black uppercase text-brand-text-primary truncate">{product.name}</p>
                            <p className="text-[10px] text-brand-text-muted font-medium mt-0.5">MRP: ₹{product.comparePrice} • Stock: {product.stock}</p>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-[10px] font-black text-brand-accent uppercase">₹{product.price}</p>
                          <p className="text-[8px] text-emerald-500 font-black">{product.discount}% OFF</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <CartRecoveryCard />
                {can('catalog') && <div className="mt-6"><ExpiryWatchCard hideWhenClear refreshKey={catalogVersion} onEdit={() => setActiveTab('products')} editLabel="Open" /><StockAlertsCard hideWhenClear refreshKey={catalogVersion} onEdit={() => setActiveTab('products')} editLabel="Open" /></div>}
              </motion.div>
            )}
            {activeTab === 'products' && (<motion.div key="products" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl"><div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 sm:mb-8"><div><h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Inventory Management</h3><div className="flex items-center gap-2 mt-1">{selectedCategoryFilter ? (<div className="flex items-center gap-2 bg-brand-accent/10 border border-brand-accent/20 px-2 py-1 rounded-full"><span className="text-[8px] font-black uppercase text-brand-accent">Filtering: {categories.find(c => c.id === selectedCategoryFilter)?.name}</span><button onClick={() => setSelectedCategoryFilter(null)} className="hover:text-brand-accent text-brand-text-muted transition-colors"><FiX className="w-2.5 h-2.5" /></button></div>) : (<p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest">Total {products.length} Products Found</p>)}</div></div><div className="flex flex-wrap gap-2 w-full sm:w-auto"><button onClick={() => downloadCatalogCsv(false)} className="flex-1 sm:flex-none whitespace-nowrap border border-brand-border px-4 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:border-brand-accent hover:text-brand-accent transition-all"><FiDownload className="inline mr-2 w-4 h-4" /> Export CSV</button><button onClick={() => setIsBulkOpen(true)} className="flex-1 sm:flex-none whitespace-nowrap border border-brand-accent/40 text-brand-accent px-4 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:bg-brand-accent/10 transition-all"><FiUpload className="inline mr-2 w-4 h-4" /> Bulk upload</button><button onClick={() => { setIsEditing(false); setEditId(null); setIsAddProductModalOpen(true); }} className="w-full sm:w-auto flex-shrink-0 whitespace-nowrap bg-brand-accent text-brand-background px-6 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:scale-105 transition-all shadow-brand-lg shadow-brand-accent/20"><FiPlus className="inline mr-2 w-4 h-4" /> Add Product</button></div></div><ExpiryWatchCard hideWhenClear refreshKey={catalogVersion} onEdit={(id) => { const p = products.find((x) => x.id === id); if (p) handleEditClick(p); }} /><StockAlertsCard hideWhenClear refreshKey={catalogVersion} onEdit={(id) => { const p = products.find((x) => x.id === id); if (p) handleEditClick(p); }} />
              {/* Phones: stacked cards */}
              <div className="md:hidden space-y-3">{products.filter(p => !selectedCategoryFilter || p.categoryId === selectedCategoryFilter).map((product) => { const activeVariants = product.variants?.filter((v: any) => v.isActive).length || 0; return (
                <div key={product.id} className="flex items-start gap-3 p-3 bg-brand-background/50 border border-brand-border rounded-brand-2xl">
                  <div className="w-14 h-14 flex-shrink-0 bg-brand-surface-alt rounded-brand-lg overflow-hidden border border-brand-border"><img src={product.images?.[0] || '/placeholder.png'} className="w-full h-full object-cover" /></div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-black uppercase text-brand-text-primary line-clamp-2">{product.name}</p>
                    <p className="text-[10px] font-bold text-brand-text-muted uppercase truncate mt-0.5">{product.brand?.name && <span className="text-brand-text-primary">{product.brand.name} • </span>}{product.category?.name || 'Uncategorized'}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
                      <span className="text-xs font-black italic text-brand-text-primary">{activeVariants > 1 ? 'from ' : ''}₹{product.price}</span>
                      <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${product.stock <= 5 ? 'bg-brand-error/10 text-brand-error' : 'bg-emerald-500/10 text-emerald-500'}`}>{product.stock} in stock</span>
                      {activeVariants > 1 && <span className="text-[9px] font-black uppercase text-brand-text-muted">{activeVariants} variants</span>}
                      {product.isActive === false ? <span className="text-[9px] font-black uppercase text-brand-text-muted">Hidden</span> : <span className="text-[9px] font-black uppercase text-emerald-500">Active</span>}
                    </div>
                  </div>
                  <button onClick={() => handleEditClick(product)} aria-label={`Edit ${product.name}`} className="flex-shrink-0 w-11 h-11 flex items-center justify-center rounded-brand-xl border border-brand-border bg-brand-surface-alt text-brand-text-muted hover:text-brand-accent hover:border-brand-accent transition-all"><FiSettings className="w-4 h-4" /></button>
                </div>
              ); })}</div>
              {/* Tablet / desktop: table */}
              <div className="hidden md:block overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b border-brand-border text-[10px] font-black uppercase tracking-widest text-brand-text-muted"><th className="pb-4 pl-4">Product</th><th className="pb-4">Category</th><th className="pb-4">Pricing (₹)</th><th className="pb-4">Stock</th><th className="pb-4">Status</th><th className="pb-4 text-right pr-4">Actions</th></tr></thead><tbody className="divide-y divide-brand-border/50">{products.filter(p => !selectedCategoryFilter || p.categoryId === selectedCategoryFilter).map((product) => (<tr key={product.id} className="group hover:bg-brand-surface-alt/20 transition-all"><td className="py-4 pl-4"><div className="flex items-center gap-4"><div className="w-12 h-12 bg-brand-surface-alt rounded-brand-lg overflow-hidden border border-brand-border"><img src={product.images?.[0] || '/placeholder.png'} className="w-full h-full object-cover" /></div><span className="text-xs font-black uppercase text-brand-text-primary">{product.name}</span></div></td><td className="py-4 text-[10px] font-bold text-brand-text-muted uppercase">{product.brand?.name && <span className="block text-brand-text-primary">{product.brand.name}</span>}{product.category?.name || 'Uncategorized'}</td><td className="py-4"><div><p className="whitespace-nowrap text-xs font-black italic text-brand-text-primary">{(product.variants?.filter((v: any) => v.isActive).length || 0) > 1 ? 'from ' : ''}₹{product.price}</p><p className="text-[8px] text-brand-text-muted line-through">₹{product.comparePrice}</p></div></td><td className="py-4"><span className={`whitespace-nowrap text-[10px] font-black uppercase px-2 py-1 rounded-full ${product.stock <= 5 ? 'bg-brand-error/10 text-brand-error' : 'bg-emerald-500/10 text-emerald-500'}`}>{product.stock} IN STOCK</span>{(product.variants?.filter((v: any) => v.isActive).length || 0) > 1 && <span className="block mt-1 text-[9px] font-black uppercase text-brand-text-muted">{product.variants.filter((v: any) => v.isActive).length} variants</span>}</td><td className="py-4">{product.isActive === false ? (<span className="text-[10px] font-black uppercase text-brand-text-muted">HIDDEN</span>) : (<span className="text-[10px] font-black uppercase text-emerald-500 flex items-center gap-1"><div className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" /> ACTIVE</span>)}</td><td className="py-4 text-right pr-4"><button onClick={() => handleEditClick(product)} className="text-brand-text-muted hover:text-brand-accent p-2 transition-all"><FiSettings className="w-4 h-4" /></button></td></tr>))}</tbody></table></div></motion.div>)}
            {activeTab === 'categories' && (
              <motion.div 
                key="categories" 
                initial={{ opacity: 0, x: 20 }} 
                animate={{ opacity: 1, x: 0 }} 
                exit={{ opacity: 0, x: -20 }} 
                className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 sm:mb-8">
                  <div>
                    <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">System Classification</h3>
                    <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Found {categories.length} Taxonomy Nodes</p>
                  </div>
                  <button 
                    onClick={() => {
                      setIsEditingCategory(false);
                      setEditingCategoryId(null);
                      setNewCategory({ name: '', description: '', image: '', parentId: '' });
                      setIsAddCategoryModalOpen(true);
                    }} 
                    className="w-full sm:w-auto flex-shrink-0 whitespace-nowrap bg-brand-accent text-brand-background px-6 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:scale-105 transition-all shadow-brand-lg shadow-brand-accent/20"
                  >
                    <FiPlus className="inline mr-2 w-4 h-4" /> Add Category
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                  {categories.map((cat) => (
                    <div key={cat.id} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-6 group hover:border-brand-accent/30 transition-all flex flex-col justify-between">
                      <div>
                        <div className="w-16 h-16 bg-brand-surface-alt rounded-brand-2xl mb-6 overflow-hidden border border-brand-border">
                          <img 
                            src={cat.image || 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?q=80&w=1000'} 
                            className="w-full h-full object-cover" 
                            onError={(e: any) => {
                              e.target.src = 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?q=80&w=1000';
                            }}
                            alt={cat.name}
                          />
                        </div>
                        <h4 className="text-sm font-black uppercase text-brand-text-primary mb-2 tracking-tight group-hover:text-brand-accent transition-colors">{cat.name}</h4>
                        <p className="text-[10px] text-brand-text-muted font-medium line-clamp-2 mb-6 h-8">{cat.description || 'System defined taxonomy node.'}</p>
                      </div>
                      <div className="flex items-center justify-between pt-4 border-t border-brand-border">
                        <div className="flex items-center gap-2">
                          <button 
                            type="button"
                            onClick={() => handleEditCategoryClick(cat)} 
                            className="p-2 text-brand-text-muted hover:text-brand-accent hover:bg-brand-accent/10 rounded-full transition-all text-brand-text-muted"
                            title="Edit Category Node"
                          >
                            <FiEdit3 className="w-3.5 h-3.5" />
                          </button>
                          <button 
                            type="button"
                            onClick={() => handleDeleteCategoryClick(cat)} 
                            className="p-2 text-brand-text-muted hover:text-brand-error hover:bg-brand-error/10 rounded-full transition-all text-brand-text-muted"
                            title="Deactivate Category Node"
                          >
                            <FiTrash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button 
                          onClick={() => { setSelectedCategoryFilter(cat.id); setActiveTab('products'); }} 
                          className="p-2 hover:bg-brand-accent hover:text-brand-background rounded-full transition-all group-hover:translate-x-1"
                          title="Inspect Product Nodes"
                        >
                          <FiArrowRight />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
            {activeTab === 'staff' && (<motion.div key="staff" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}><StaffManager /></motion.div>)}
            {activeTab === 'gst' && (<motion.div key="gst" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}><GstReport /></motion.div>)}
            {activeTab === 'activity' && (<motion.div key="activity" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}><ActivityLog /></motion.div>)}
            {activeTab === 'returns' && (<motion.div key="returns" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}><ReturnsManager /></motion.div>)}
            {activeTab === 'coupons' && (<motion.div key="coupons" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}><CouponManager /></motion.div>)}
            {activeTab === 'brands' && (<motion.div key="brands" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}><BrandManager brands={brands} onChanged={fetchBrands} /></motion.div>)}
            {activeTab === 'customers' && (<motion.div key="customers" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl"><div className="flex items-center justify-between mb-8"><div><h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Customer Directory</h3><p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Found {customers.length} Users</p></div></div><div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">{customers.map((customer) => (<div key={customer.id} className="min-w-0 bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4 sm:p-6 hover:border-brand-accent/30 transition-all group"><div className="flex items-center gap-4 mb-6"><div className="w-12 h-12 flex-shrink-0 bg-brand-accent/10 border border-brand-accent/20 rounded-full flex items-center justify-center text-brand-accent font-black text-lg">{customer.name?.charAt(0)}</div><div><h4 className="text-sm font-black uppercase text-brand-text-primary">{customer.name}</h4><p className="text-[10px] font-black uppercase text-brand-text-muted">{customer.role || 'CUSTOMER'}</p></div></div><div className="space-y-3"><div className="flex items-center gap-3 text-brand-text-muted"><FiMail className="w-3.5 h-3.5 flex-shrink-0" /> <span className="text-[10px] font-bold break-all">{customer.email}</span></div><div className="flex items-center gap-3 text-brand-text-muted"><FiPhone className="w-3.5 h-3.5" /> <span className="text-[10px] font-bold">{customer.phone || 'N/A'}</span></div></div><div className="mt-6 pt-6 border-t border-brand-border flex justify-between items-center"><div className="flex items-center gap-2"><FiShoppingBag className="w-3.5 h-3.5 text-brand-accent" /> <span className="text-[10px] font-black uppercase">{customer._count?.orders || 0} ORDERS</span></div><button onClick={() => setSelectedCustomer(customer)} className="py-2 text-[9px] font-black uppercase tracking-widest text-brand-accent flex items-center gap-1 group-hover:gap-2 transition-all">VIEW PROFILE <FiArrowRight /></button></div></div>))}</div></motion.div>)}
            {activeTab === 'orders' && (
              <motion.div key="orders" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 sm:mb-8 gap-4 sm:gap-6">
                  <div>
                    <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Sales Ledger</h3>
                    <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
                      {visibleOrders().length} Operations Filtered
                    </p>
                  </div>
                  
                  <div className="flex flex-wrap items-center gap-3">
                    {/* Header search is hidden on phones; mirror it here */}
                    <div className="relative w-full sm:hidden">
                      <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-text-muted w-4 h-4" />
                      <input
                        type="text"
                        placeholder="SEARCH ORDER ID / CUSTOMER..."
                        value={globalSearch}
                        onChange={(e) => setGlobalSearch(e.target.value)}
                        className="w-full bg-brand-background/50 border border-brand-border rounded-brand-xl py-2.5 pl-11 pr-4 text-[10px] font-black uppercase tracking-widest focus:border-brand-accent outline-none transition-all"
                      />
                    </div>
                    <button 
                      onClick={fetchOrders}
                      className="flex items-center gap-2 bg-brand-accent/10 border border-brand-accent/20 rounded-brand-xl px-4 py-2 text-[10px] font-black uppercase tracking-widest text-brand-accent hover:bg-brand-accent hover:text-brand-background transition-all"
                    >
                      <FiRefreshCw className="w-3 h-3" /> Sync Ledger
                    </button>
                    <button
                      onClick={exportOrdersCsv}
                      className="flex items-center gap-2 bg-brand-background/50 border border-brand-border rounded-brand-xl px-4 py-2 text-[10px] font-black uppercase tracking-widest text-brand-text-primary hover:border-brand-accent hover:text-brand-accent transition-all"
                    >
                      <FiDownload className="w-3 h-3" /> Export CSV
                    </button>
                    <div className="flex items-center gap-2 bg-brand-background/50 border border-brand-border rounded-brand-xl px-3 py-2">
                      <FiFilter className="text-brand-accent w-3 h-3" />
                      <select 
                        value={orderStatusFilter} 
                        onChange={(e) => setOrderStatusFilter(e.target.value)}
                        className="bg-transparent text-[10px] font-black uppercase tracking-widest outline-none cursor-pointer text-brand-text-primary"
                      >
                        <option value="ALL">All Status</option>
                        <option value="PENDING">Pending</option>
                        <option value="CONFIRMED">Confirmed</option>
                        <option value="PROCESSING">Processing</option>
                        <option value="SHIPPED">Shipped</option>
                        <option value="DELIVERED">Delivered</option>
                        <option value="RTO">Returned to origin (RTO)</option>
                        <option value="CANCELLED">Cancelled</option>
                        <option value="REFUNDED">Refunded</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2 bg-brand-background/50 border border-brand-border rounded-brand-xl px-3 py-2">
                      <FiTrendingUp className="text-brand-accent w-3 h-3" />
                      <select 
                        value={orderSort} 
                        onChange={(e) => setOrderSort(e.target.value)}
                        className="bg-transparent text-[10px] font-black uppercase tracking-widest outline-none cursor-pointer text-brand-text-primary"
                      >
                        <option value="newest">Newest First</option>
                        <option value="oldest">Oldest First</option>
                        <option value="highest">Highest Value</option>
                        <option value="lowest">Lowest Value</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  {visibleOrders()
                    .map((order) => (
                    <div key={order.id} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4 sm:p-6 hover:border-brand-accent/30 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6 group">
                      <div className="flex items-center gap-4 sm:gap-6 min-w-0">
                        <div className="w-12 h-12 flex-shrink-0 bg-brand-surface-alt rounded-brand-xl flex items-center justify-center border border-brand-border group-hover:bg-brand-accent/10 transition-colors">
                          <FiShoppingBag className="text-brand-text-muted group-hover:text-brand-accent transition-colors" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="text-xs font-black uppercase text-brand-text-primary">ORDER #{order.id.slice(-8).toUpperCase()}</span>
                            <span className={cn(
                              "text-[8px] font-black uppercase px-2 py-0.5 rounded-full border",
                              order.status === 'DELIVERED' ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" :
                              order.status === 'CANCELLED' ? "bg-brand-error/10 text-brand-error border-brand-error/20" :
                              order.status === 'PENDING' ? "bg-amber-500/10 text-amber-500 border-amber-500/20" :
                              "bg-brand-accent/10 text-brand-accent border-brand-accent/20"
                            )}>
                              {order.status}
                            </span>
                          </div>
                          <p className="text-[10px] font-black uppercase text-brand-text-muted mt-1">
                            <span 
                              onClick={() => setSelectedCustomer(order.user)}
                              className="hover:text-brand-accent cursor-pointer transition-colors"
                            >
                              {order.user?.name}
                            </span>
                            <span className="mx-1.5 opacity-30">•</span>
                            {new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-8 w-full sm:w-auto">
                        <div className="sm:text-right">
                          <p className="text-xs font-black italic text-brand-text-muted uppercase tracking-widest mb-0.5">Tactical Value</p>
                          <p className="text-lg font-black italic text-brand-accent tracking-tighter">₹{order.total?.toLocaleString()}</p>
                        </div>
                        <button 
                          onClick={() => setSelectedOrder(order)}
                          aria-label="Open order details"
                          className="p-3 bg-brand-surface-alt border border-brand-border rounded-brand-xl hover:border-brand-accent hover:text-brand-accent transition-all"
                        >
                          <FiArrowRight />
                        </button>
                      </div>
                    </div>
                  ))}
                  
                  {orders.filter(order => orderStatusFilter === 'ALL' || order.status === orderStatusFilter).length === 0 && (
                    <div className="py-20 text-center border border-dashed border-brand-border rounded-brand-3xl">
                      <FiShoppingBag className="w-12 h-12 text-brand-text-muted mx-auto mb-4 opacity-20" />
                      <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">No tactical operations found matching criteria</p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
            {activeTab === 'settings' && (
              <motion.div key="settings" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }} className="space-y-8">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                  {/* Profile Section */}
                  <div className="lg:col-span-2 space-y-8">
                    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                      <div className="flex items-center gap-4 mb-8">
                        <div className="p-3 bg-brand-accent/10 rounded-brand-xl text-brand-accent"><FiUsers className="w-6 h-6" /></div>
                        <div>
                          <h3 className="text-xl font-black italic uppercase tracking-tighter">Administrator Profile</h3>
                          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-0.5">Master Identity Configuration</p>
                        </div>
                      </div>
                      <form className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiType className="text-brand-accent" /> Full Name</label>
                            <input type="text" placeholder="Administrator" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3.5 text-xs font-bold focus:border-brand-accent outline-none transition-all" />
                          </div>
                          <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiMail className="text-brand-accent" /> Email Address</label>
                            <input type="email" placeholder="admin@alphapowerzone.com" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3.5 text-xs font-bold focus:border-brand-accent outline-none transition-all" />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiPhone className="text-brand-accent" /> Tactical Contact</label>
                          <input type="text" placeholder="+91 98765 43210" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3.5 text-xs font-bold focus:border-brand-accent outline-none transition-all" />
                        </div>
                        <button type="button" className="bg-brand-accent text-brand-background px-8 py-3.5 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:scale-105 transition-all shadow-brand-lg shadow-brand-accent/20">Sync Profile Data</button>
                      </form>
                    </div>

                    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                      <div className="flex items-center gap-4 mb-8">
                        <div className="p-3 bg-brand-error/10 rounded-brand-xl text-brand-error"><FiShield className="w-6 h-6" /></div>
                        <div>
                          <h3 className="text-xl font-black italic uppercase tracking-tighter">Security Protocol</h3>
                          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-0.5">Credential Rotation & Protection</p>
                        </div>
                      </div>
                      <form className="space-y-6">
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2">Current Password</label>
                          <input type="password" placeholder="••••••••" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3.5 text-xs font-bold focus:border-brand-accent outline-none transition-all" />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2">New Password</label>
                            <input type="password" placeholder="••••••••" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3.5 text-xs font-bold focus:border-brand-accent outline-none transition-all" />
                          </div>
                          <div className="space-y-2">
                            <label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2">Confirm Rotation</label>
                            <input type="password" placeholder="••••••••" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3.5 text-xs font-bold focus:border-brand-accent outline-none transition-all" />
                          </div>
                        </div>
                        <button type="button" className="bg-brand-error text-white px-8 py-3.5 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:scale-105 transition-all shadow-brand-lg shadow-brand-error/20">Initiate Rotation</button>
                      </form>
                    </div>
                  </div>

                  {/* Sidebar Settings */}
                  <div className="space-y-8">
                    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl">
                      <h3 className="text-xs font-black uppercase tracking-widest mb-6">Global Preferences</h3>
                      <div className="space-y-6">
                        <div className="flex items-center justify-between p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl">
                          <div>
                            <p className="text-[10px] font-black uppercase text-brand-text-primary">Maintenance Mode</p>
                            <p className="text-[8px] text-brand-text-muted font-bold uppercase mt-1">Restrict Public Access</p>
                          </div>
                          <div 
                            onClick={() => {
                              setMaintenanceMode(!maintenanceMode);
                              toast.success(`Protocol: Maintenance Mode ${!maintenanceMode ? 'ENGAGED' : 'DISENGAGED'}`);
                            }}
                            className={`w-10 h-5 ${maintenanceMode ? 'bg-brand-error' : 'bg-brand-border'} rounded-full relative p-1 cursor-pointer transition-all duration-300`}
                          >
                            <motion.div animate={{ x: maintenanceMode ? 20 : 0 }} className={`w-3 h-3 ${maintenanceMode ? 'bg-white' : 'bg-brand-text-muted'} rounded-full shadow-sm`} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl">
                          <div>
                            <p className="text-[10px] font-black uppercase text-brand-text-primary">Order Notifications</p>
                            <p className="text-[8px] text-brand-text-muted font-bold uppercase mt-1">Real-time System Alerts</p>
                          </div>
                          <div 
                            onClick={() => {
                              setOrderNotifications(!orderNotifications);
                              toast.success(`Protocol: Alerts ${!orderNotifications ? 'ENABLED' : 'MUTED'}`);
                            }}
                            className={`w-10 h-5 ${orderNotifications ? 'bg-brand-accent' : 'bg-brand-border'} rounded-full relative p-1 cursor-pointer transition-all duration-300`}
                          >
                            <motion.div animate={{ x: orderNotifications ? 20 : 0 }} className={`w-3 h-3 ${orderNotifications ? 'bg-white' : 'bg-brand-text-muted'} rounded-full shadow-sm`} />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="bg-brand-accent/5 border border-brand-accent/20 rounded-brand-3xl p-4 sm:p-8 backdrop-blur-xl relative overflow-hidden group">
                      <div className="relative z-10">
                        <h4 className="text-brand-accent text-[10px] font-black uppercase tracking-widest mb-2">System Version</h4>
                        <p className="text-2xl font-black italic tracking-tighter text-brand-text-primary">v2.4.0 ALPHA</p>
                        <p className="text-[9px] text-brand-text-muted font-bold mt-4 leading-relaxed uppercase">The system is currently running on the master branch with full tactical synchronization enabled.</p>
                      </div>
                      <div className="absolute -bottom-4 -right-4 opacity-5 group-hover:scale-110 transition-transform">
                        <FiSettings className="w-32 h-32 rotate-12" />
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Product create/edit with variants */}
      <ProductFormModal
        open={isAddProductModalOpen}
        product={isEditing && editId ? products.find((p) => p.id === editId) || null : null}
        categories={categories}
        brands={brands}
        onClose={() => { setIsAddProductModalOpen(false); setIsEditing(false); setEditId(null); }}
        onSaved={() => { fetchProducts(); fetchBrands(); setCatalogVersion((v) => v + 1); }}
      />
      <BulkUploadModal
        open={isBulkOpen}
        onClose={() => setIsBulkOpen(false)}
        onDone={() => { fetchProducts(); fetchBrands(); fetchCategories(); setCatalogVersion((v) => v + 1); }}
      />

      <AnimatePresence>{isAddCategoryModalOpen && (<div className="fixed inset-0 z-[100] flex items-center justify-center p-4"><motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => { setIsAddCategoryModalOpen(false); setIsEditingCategory(false); setEditingCategoryId(null); setNewCategory({ name: '', description: '', image: '', parentId: '' }); }} className="absolute inset-0 bg-brand-background/80 backdrop-blur-md" /><motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }} className="relative w-full max-w-lg max-h-[90vh] flex flex-col bg-brand-surface-alt border border-brand-border rounded-brand-3xl shadow-brand-2xl overflow-hidden"><div className="flex-shrink-0 p-5 sm:p-8 border-b border-brand-border bg-brand-background/50 flex items-center justify-between gap-4"><div className="min-w-0"><h3 className="text-lg sm:text-xl font-black italic uppercase tracking-tighter">{isEditingCategory ? 'Taxonomy Modification' : 'Taxonomy Initialization'}</h3><p className="text-[9px] text-brand-text-muted font-black uppercase tracking-widest mt-1">{isEditingCategory ? 'Updating Classification Node' : 'Establishing New Classification Node'}</p></div><button onClick={() => { setIsAddCategoryModalOpen(false); setIsEditingCategory(false); setEditingCategoryId(null); setNewCategory({ name: '', description: '', image: '', parentId: '' }); }} className="flex-shrink-0 p-2 -m-2 text-brand-text-muted hover:text-brand-error transition-all"><FiX className="w-5 h-5" /></button></div><form onSubmit={handleCreateCategory} className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-8 space-y-6"><div className="space-y-2"><label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiType className="text-brand-accent" /> Category Name</label><input required type="text" placeholder="e.g. PERFORMANCE GEAR" className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3 text-xs font-bold focus:border-brand-accent outline-none transition-all" value={newCategory.name} onChange={(e) => setNewCategory({...newCategory, name: e.target.value})} /></div><div className="space-y-2"><label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiLayers className="text-brand-accent" /> Parent Category</label><select className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3 text-xs font-bold focus:border-brand-accent outline-none transition-all" value={newCategory.parentId} onChange={(e) => setNewCategory({...newCategory, parentId: e.target.value})}><option value="">None (top-level, e.g. Footwear)</option>{categories.filter((c: any) => !c.parentId && c.id !== editingCategoryId).map((c: any) => (<option key={c.id} value={c.id}>{c.name}</option>))}</select><p className="text-[9px] text-brand-text-muted font-bold">Sub-category example: Footwear → Sports Shoes</p></div><div className="space-y-4"><label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiImage className="text-brand-accent" /> Category Visual Identifier</label><div className="flex gap-2 p-1 bg-brand-background border border-brand-border rounded-brand-xl"><button type="button" onClick={() => setImageMethod('url')} className={`flex-1 py-2 rounded-brand-lg text-[10px] font-black uppercase tracking-widest transition-all ${imageMethod === 'url' ? 'bg-brand-accent text-brand-background' : 'text-brand-text-muted'}`}>URL</button><button type="button" onClick={() => setImageMethod('upload')} className={`flex-1 py-2 rounded-brand-lg text-[10px] font-black uppercase tracking-widest transition-all ${imageMethod === 'upload' ? 'bg-brand-accent text-brand-background' : 'text-brand-text-muted'}`}>UPLOAD</button></div>{imageMethod === 'url' ? (<input type="url" placeholder="https://..." className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3 text-xs font-bold focus:border-brand-accent outline-none transition-all" value={newCategory.image} onChange={(e) => setNewCategory({...newCategory, image: e.target.value})} />) : (<div className="flex items-center gap-4"><input type="file" accept="image/*" className="hidden" ref={fileInputRef} onChange={(e) => handleFileUpload(e, 'category')} /><button type="button" onClick={() => fileInputRef.current?.click()} className="w-full border-2 border-dashed border-brand-border rounded-brand-xl py-6 flex flex-col items-center justify-center text-brand-text-muted hover:border-brand-accent transition-all">{newCategory.image ? (<img src={newCategory.image} className="w-12 h-12 object-cover rounded-brand-lg mb-2" />) : (<FiUpload className="w-6 h-6 mb-2" />)}<span className="text-[8px] font-black uppercase tracking-widest">Select Image</span></button></div>)}</div><div className="space-y-2"><label className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-2"><FiBookOpen className="text-brand-accent" /> Brief Protocol</label><textarea rows={3} placeholder="Describe..." className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3 text-xs font-bold focus:border-brand-accent outline-none transition-all resize-none" value={newCategory.description} onChange={(e) => setNewCategory({...newCategory, description: e.target.value})} /></div><button type="submit" className="w-full bg-brand-accent text-brand-background py-4 rounded-brand-2xl text-[10px] font-black uppercase tracking-[0.3em] hover:scale-[1.02] active:scale-[0.98] transition-all shadow-brand-lg shadow-brand-accent/20">{isEditingCategory ? 'Update Node' : 'Establish Node'}</button></form></motion.div></div>)}</AnimatePresence>
      <AnimatePresence>{selectedCustomer && (<div className="fixed inset-0 z-[100] flex items-center justify-center p-4"><motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSelectedCustomer(null)} className="absolute inset-0 bg-brand-background/80 backdrop-blur-md" /><motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }} className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-brand-surface-alt border border-brand-border rounded-brand-3xl shadow-brand-2xl"><div className="h-24 sm:h-32 bg-brand-accent relative rounded-t-brand-3xl overflow-hidden"><button onClick={() => setSelectedCustomer(null)} className="absolute top-4 right-4 sm:top-6 sm:right-6 w-10 h-10 bg-brand-background/20 backdrop-blur-md rounded-full flex items-center justify-center text-white hover:bg-brand-background/40 transition-all"><FiX className="w-5 h-5" /></button></div><div className="px-5 sm:px-8 pb-6 sm:pb-10 -mt-12 sm:-mt-16"><div className="flex flex-col items-start sm:flex-row sm:items-end gap-3 sm:gap-6 mb-8"><div className="w-24 h-24 sm:w-32 sm:h-32 flex-shrink-0 rounded-brand-3xl bg-brand-background border-4 border-brand-surface-alt flex items-center justify-center text-brand-accent text-3xl sm:text-4xl font-black shadow-brand-lg z-10">{selectedCustomer.name?.charAt(0)}</div><div className="sm:pb-2 min-w-0"><h3 className="text-xl sm:text-3xl font-black italic uppercase tracking-tighter text-brand-text-primary break-words">{selectedCustomer.name}</h3><div className="flex items-center gap-2 text-brand-accent"><FiShield className="w-4 h-4" /><span className="text-[10px] font-black uppercase tracking-widest italic">{selectedCustomer.role || 'VERIFIED CUSTOMER'}</span></div></div></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-6 sm:gap-8 mb-8 sm:mb-10"><div className="space-y-6 min-w-0"><div><label className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted block mb-2">Email</label><div className="flex items-center gap-3 text-brand-text-primary"><FiMail className="w-4 h-4 flex-shrink-0 text-brand-accent" /><span className="text-sm font-bold break-all">{selectedCustomer.email}</span></div></div><div><label className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted block mb-2">Phone</label><div className="flex items-center gap-3 text-brand-text-primary"><FiPhone className="w-4 h-4 text-brand-accent" /><span className="text-sm font-bold">{selectedCustomer.phone || 'N/A'}</span></div></div></div><div className="space-y-6"><div><label className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted block mb-2">Joined</label><div className="flex items-center gap-3 text-brand-text-primary"><FiCalendar className="w-4 h-4 text-brand-accent" /><span className="text-sm font-bold">{new Date(selectedCustomer.createdAt).toLocaleDateString()}</span></div></div></div></div><div className="grid grid-cols-3 gap-2 sm:gap-4"><div className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-3 sm:p-4 text-center"><p className="text-[9px] font-black uppercase text-brand-text-muted mb-1">Orders</p><p className="text-base sm:text-xl font-black italic text-brand-text-primary">{selectedCustomer._count?.orders || 0}</p></div><div className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-3 sm:p-4 text-center"><p className="text-[9px] font-black uppercase text-brand-text-muted mb-1">Loyalty</p><p className="text-base sm:text-xl font-black italic text-brand-accent">TIER 1</p></div><div className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-3 sm:p-4 text-center"><p className="text-[9px] font-black uppercase text-brand-text-muted mb-1">Status</p><p className="text-base sm:text-xl font-black italic text-emerald-500">ACTIVE</p></div></div></div></motion.div></div>)}</AnimatePresence>
      
      {/* Order Details Modal */}
      <AnimatePresence>
        {selectedOrder && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSelectedOrder(null)} className="absolute inset-0 bg-brand-background/80 backdrop-blur-md" />
            <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }} className="relative w-full max-w-2xl max-h-[90vh] flex flex-col bg-brand-surface-alt border border-brand-border rounded-brand-3xl overflow-hidden shadow-2xl">
              <div className="flex-shrink-0 p-5 sm:p-8 border-b border-brand-border flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-lg sm:text-2xl font-black italic uppercase tracking-tighter">Mission Intelligence</h3>
                  <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1 break-all">ORDER #{selectedOrder.id.toUpperCase()}</p>
                  {selectedOrder.invoiceNumber && (
                    <button onClick={() => openInvoice(selectedOrder.id)} className="mt-2 text-[10px] font-black uppercase tracking-widest text-brand-accent hover:underline">
                      Invoice {selectedOrder.invoiceNumber} (PDF)
                    </button>
                  )}
                </div>
                <button onClick={() => setSelectedOrder(null)} aria-label="Close" className="flex-shrink-0 p-2 hover:bg-brand-background rounded-full transition-all text-brand-text-muted hover:text-brand-accent"><FiX className="w-5 h-5" /></button>
              </div>
              
              <div className="flex-1 min-h-0 p-5 sm:p-8 sm:max-h-[60vh] overflow-y-auto space-y-6 sm:space-y-8 custom-scrollbar">
                {can('refunds') && <OrderRefundBox order={selectedOrder} onChanged={fetchOrders} />}
                {can('shipping') && <ShippingPanel order={selectedOrder} onChanged={fetchOrders} />}

                {/* Order Items */}
                <div className="space-y-4">
                  <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-accent">Payload Composition</h4>
                  <div className="space-y-3">
                    {selectedOrder.items?.map((item: any) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 p-3 sm:p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl group/item">
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                          <div className="w-12 h-12 flex-shrink-0 bg-brand-surface-alt rounded-brand-lg overflow-hidden border border-brand-border">
                            <img 
                              src={item.product?.images?.[0] || '/images/placeholder.jpg'} 
                              alt={item.product?.name}
                              className="w-full h-full object-cover"
                              onError={(e: any) => e.target.src = '/images/placeholder.jpg'}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black uppercase text-brand-text-primary break-words">{item.product?.name || 'Unknown Product'}</p>
                            {(item.variantLabel || item.sku) && (
                              <p className="text-[10px] text-brand-accent font-black mt-0.5">
                                {item.variantLabel}{item.variantLabel && item.sku ? ' • ' : ''}{item.sku && `SKU ${item.sku}`}
                              </p>
                            )}
                            <p className="text-[10px] text-brand-text-muted font-bold mt-0.5">Qty: {item.qty} • Price: ₹{item.price}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
                          <div className="text-right">
                            <p className="text-xs font-black italic text-brand-accent">₹{(item.price * item.qty).toLocaleString()}</p>
                          </div>
                          {item.product?.slug && (
                            <Link 
                              to={`/product/${item.product.slug}`}
                              target="_blank"
                              className="p-2 bg-brand-surface-alt border border-brand-border rounded-brand-lg text-brand-text-muted hover:text-brand-accent hover:border-brand-accent transition-all lg:opacity-0 lg:group-hover/item:opacity-100"
                              title="Inspect Product Node"
                            >
                              <FiArrowRight className="w-3.5 h-3.5" />
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
                  {/* Shipping Info */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-accent">Tactical Deployment</h4>
                    <div className="p-5 bg-brand-background/50 border border-brand-border rounded-brand-2xl space-y-2 min-h-[100px]">
                      {selectedOrder.address ? (
                        <>
                          <p className="text-[10px] font-black uppercase text-brand-text-primary">{selectedOrder.address.name}</p>
                          <p className="text-[10px] font-bold text-brand-text-muted leading-relaxed">
                            {selectedOrder.address.line1}<br />
                            {selectedOrder.address.line2 && <>{selectedOrder.address.line2}<br /></>}
                            {selectedOrder.address.city}, {selectedOrder.address.state} - {selectedOrder.address.pincode}
                          </p>
                          <p className="text-[10px] font-black text-brand-accent mt-2">{selectedOrder.address.phone}</p>
                        </>
                      ) : (
                        <p className="text-[10px] font-black uppercase text-brand-error/50 italic">No Address Payload Detected</p>
                      )}
                    </div>
                  </div>

                  {/* Payment Info */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-accent">Financial Status</h4>
                    <div className="p-5 bg-brand-background/50 border border-brand-border rounded-brand-2xl space-y-3">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-black uppercase text-brand-text-muted">Method</span>
                        <span className="text-[10px] font-black uppercase text-brand-text-primary">{selectedOrder.paymentMethod}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-black uppercase text-brand-text-muted">Status</span>
                        <span className={cn(
                          "text-[9px] font-black uppercase px-2 py-0.5 rounded-full",
                          selectedOrder.paymentStatus === 'PAID' ? "bg-emerald-500/10 text-emerald-500" : "bg-brand-error/10 text-brand-error"
                        )}>{selectedOrder.paymentStatus}</span>
                      </div>
                      <div className="pt-3 border-t border-brand-border flex justify-between items-center">
                        <span className="text-[10px] font-black uppercase text-brand-text-muted">Total Value</span>
                        <span className="text-sm font-black italic text-brand-accent">₹{selectedOrder.total?.toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Protocol Control */}
                <div className="space-y-4">
                  <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-accent">Protocol Authorization</h4>
                  <div className="flex items-center gap-4">
                    <select 
                      value={selectedOrder.status}
                      onChange={(e) => handleUpdateOrderStatus(selectedOrder.id, e.target.value)}
                      className="flex-1 min-w-0 bg-brand-background border border-brand-border rounded-brand-xl px-5 py-3.5 text-xs sm:text-[10px] font-black uppercase tracking-widest outline-none focus:border-brand-accent transition-all cursor-pointer"
                    >
                      <option value="PENDING">Pending (awaiting payment)</option>
                      <option value="CONFIRMED">Confirmed</option>
                      <option value="PROCESSING">Packed / courier booked</option>
                      <option value="SHIPPED">Shipped</option>
                      <option value="DELIVERED">Delivered</option>
                      <option value="RTO">Returned to origin (RTO)</option>
                      <option value="CANCELLED">Cancelled</option>
                      <option value="REFUNDED">Refunded</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex-shrink-0 p-4 sm:p-8 bg-brand-background/50 border-t border-brand-border flex justify-end">
                <button onClick={() => setSelectedOrder(null)} className="w-full sm:w-auto px-8 py-3.5 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] text-brand-text-muted hover:border-brand-accent hover:text-brand-accent transition-all">Close Intelligence Report</button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Category Reassignment Modal */}
      <AnimatePresence>
        {categoryToDelete && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }} 
              animate={{ opacity: 1 }} 
              exit={{ opacity: 0 }} 
              onClick={() => { setCategoryToDelete(null); setProductsToReassign([]); }} 
              className="absolute inset-0 bg-brand-background/80 backdrop-blur-md" 
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }} 
              animate={{ opacity: 1, scale: 1, y: 0 }} 
              exit={{ opacity: 0, scale: 0.95, y: 20 }} 
              className="relative w-full max-w-2xl max-h-[90vh] flex flex-col bg-brand-surface-alt border border-brand-border rounded-brand-3xl shadow-brand-2xl overflow-hidden"
            >
              <div className="flex-shrink-0 p-5 sm:p-8 border-b border-brand-border bg-brand-background/50 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-lg sm:text-xl font-black italic uppercase tracking-tighter">Decommissioning Protocol</h3>
                  <p className="text-[9px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
                    Reassigning Products for Category: {categoryToDelete.name}
                  </p>
                </div>
                <button 
                  onClick={() => { setCategoryToDelete(null); setProductsToReassign([]); }} 
                  className="flex-shrink-0 p-2 -m-2 text-brand-text-muted hover:text-brand-error transition-all"
                >
                  <FiX className="w-5 h-5" />
                </button>
              </div>
              
              <div className="flex-1 min-h-0 p-5 sm:p-8 sm:max-h-[50vh] overflow-y-auto space-y-4 custom-scrollbar">
                <p className="text-xs text-brand-text-secondary leading-relaxed">
                  Before deactivating the classification node <strong>{categoryToDelete.name}</strong>, please reassign its active product nodes to other categories individually, or set them to have no category representation.
                </p>
                
                <div className="space-y-3 pt-4">
                  {productsToReassign.map((p, idx) => (
                    <div key={p.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl gap-4">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-brand-surface-alt rounded-brand-lg overflow-hidden border border-brand-border flex-shrink-0">
                          <img 
                            src={p.images?.[0] || 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?q=80&w=1000'} 
                            alt={p.name}
                            className="w-full h-full object-cover"
                            onError={(e: any) => e.target.src = 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?q=80&w=1000'}
                          />
                        </div>
                        <div>
                          <p className="text-xs font-black uppercase text-brand-text-primary line-clamp-1">{p.name}</p>
                          <p className="text-[8px] font-black uppercase tracking-widest text-brand-text-muted mt-0.5">Active Product Node</p>
                        </div>
                      </div>
                      
                      <div className="w-full sm:w-60">
                        <select 
                          value={p.categoryId || ''} 
                          onChange={(e) => {
                            const val = e.target.value;
                            setProductsToReassign(prev => prev.map((item, i) => i === idx ? { ...item, categoryId: val || null } : item));
                          }}
                          className="w-full bg-brand-background border border-brand-border rounded-brand-xl px-4 py-2.5 text-[10px] font-black uppercase tracking-widest outline-none focus:border-brand-accent transition-all cursor-pointer"
                        >
                          <option value="">None (No Category)</option>
                          {categories
                            .filter(cat => cat.id !== categoryToDelete.id)
                            .map(cat => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name.toUpperCase()}
                              </option>
                            ))
                          }
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              
              <div className="flex-shrink-0 p-4 sm:p-8 bg-brand-background/50 border-t border-brand-border flex flex-col-reverse sm:flex-row gap-3 sm:gap-4 justify-end">
                <button 
                  onClick={() => { setCategoryToDelete(null); setProductsToReassign([]); }} 
                  className="px-6 py-3 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] text-brand-text-muted hover:border-brand-accent hover:text-brand-accent transition-all"
                >
                  Cancel Protocol
                </button>
                <button 
                  onClick={handleConfirmDeleteCategory}
                  className="px-6 py-3 bg-brand-error text-brand-background rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] hover:scale-105 active:scale-95 transition-all shadow-brand-lg shadow-brand-error/20"
                >
                  Execute Deactivation
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden"><div className="absolute top-0 right-0 w-[500px] h-[500px] bg-brand-accent/5 rounded-full blur-[120px]" /><div className="absolute bottom-0 left-0 w-[600px] h-[600px] bg-blue-500/5 rounded-full blur-[150px]" /></div>
    </div>
  );
};

export default OwnerDashboard;
