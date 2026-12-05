import axios, { AxiosInstance, InternalAxiosRequestConfig, AxiosResponse, AxiosError } from 'axios';
import toast from 'react-hot-toast';
import { useAuthStore } from '../store/authStore';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Background request: don't show an error toast if it fails. */
    silent?: boolean;
  }
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';

/** Owner/admin screens use the owner token; every other page uses the customer token. */
const isOwnerArea = () =>
  typeof window !== 'undefined' &&
  (window.location.pathname.startsWith('/owner') || window.location.pathname.startsWith('/admin'));

const clearOwnerSession = () => {
  localStorage.removeItem('apz_owner_token');
  localStorage.removeItem('apz-owner-storage');
};

/**
 * Base axios instance for AlphaPowerZone API
 */
const axiosInstance: AxiosInstance = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  timeout: 150000, // AI plan generation can take a while on a cold start
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Request Interceptor
 * Attaches exactly one token: owner token on admin screens, customer token elsewhere.
 * (Previously the customer token was sent even on admin screens when both existed.)
 */
axiosInstance.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = isOwnerArea() ? localStorage.getItem('apz_owner_token') : localStorage.getItem('apz_token');
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: AxiosError) => Promise.reject(error)
);

/**
 * Response Interceptor
 * 401 -> session expired: clear the right session and send the user to the right login page,
 * but only if they were actually logged in (guests browsing are never bounced to /login).
 */
axiosInstance.interceptors.response.use(
  (response: AxiosResponse) => response,
  (error: AxiosError) => {
    const status = error.response ? error.response.status : null;
    const sentToken = !!(error.config?.headers as any)?.Authorization;

    if (status === 401 && sentToken && error.config?.silent && !isOwnerArea()) {
      // Background request (e.g. cart sync) with an expired login: sign out quietly instead of
      // pulling the shopper away from the page they are on.
      useAuthStore.getState().logout();
    } else if (status === 401 && sentToken) {
      if (isOwnerArea()) {
        clearOwnerSession();
        if (window.location.pathname !== '/owner/login') {
          toast.error('Admin session expired. Please login again.');
          window.location.href = '/owner/login';
        }
      } else {
        localStorage.removeItem('apz_token');
        localStorage.removeItem('apz_user');
        if (window.location.pathname !== '/login') {
          toast.error('Session expired. Please login again.');
          window.location.href = `/login?redirect=${encodeURIComponent(window.location.pathname)}`;
        }
      }
    } else if (!error.config?.silent) {
      const errorMessage =
        (error.response?.data as any)?.message ||
        (error.code === 'ECONNABORTED' ? 'Request timed out. Please try again.' : 'Something went wrong. Please try again.');
      toast.error(errorMessage);
    }

    return Promise.reject(error);
  }
);

export default axiosInstance;
