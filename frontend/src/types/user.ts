import { Address } from './order';

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string;
  /** Verified mobile (10 digits), if the customer added one */
  mobile?: string | null;
  avatar?: string;
  addresses?: Address[];
  role: 'user' | 'admin' | 'owner';
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}
