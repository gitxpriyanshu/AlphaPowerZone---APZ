import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';
import prisma from '../config/database.js';

/**
 * Middleware to verify Owner JWT
 */
export const verifyOwnerJWT = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.headers['x-owner-token']?.toString() || req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
      throw new ApiError(401, 'Unauthorized owner request');
    }

    const decodedToken = jwt.verify(token, env.JWT_SECRET) as { id: string, role: string };

    if (decodedToken.role !== 'owner') {
      throw new ApiError(403, 'Forbidden: Owner access only');
    }

    const owner = await prisma.owner.findUnique({
      where: { id: decodedToken.id },
      select: {
        id: true,
        email: true,
        name: true,
      },
    });

    if (!owner) {
      throw new ApiError(401, 'Invalid access token');
    }

    req.owner = owner;
    next();
  } catch (error) {
    throw new ApiError(401, 'Invalid access token');
  }
});

/**
 * Like verifyOwnerJWT but never rejects: sets req.owner when a valid owner token is
 * present, otherwise continues as a normal public request. Used on product GET
 * routes so the admin panel sees cost prices and inactive products, customers don't.
 */
export const optionalOwner = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const token = req.headers['x-owner-token']?.toString() || req.headers.authorization?.replace('Bearer ', '');
    if (token) {
      const decoded = jwt.verify(token, env.JWT_SECRET) as { id: string; role?: string };
      if (decoded.role === 'owner') {
        const owner = await prisma.owner.findUnique({
          where: { id: decoded.id },
          select: { id: true, email: true, name: true },
        });
        if (owner) req.owner = owner;
      }
    }
  } catch {
    // invalid/expired token on a public route: treat as anonymous
  }
  next();
};
