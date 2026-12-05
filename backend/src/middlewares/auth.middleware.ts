import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';
import prisma from '../config/database.js';
import { issuedBeforePasswordChange } from '../services/password.service.js';

/**
 * Middleware to verify JWT and attach user to request object
 */
export const verifyJWT = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
      throw new ApiError(401, 'Unauthorized request');
    }

    const decodedToken = jwt.verify(token, env.JWT_SECRET) as { id: string; type?: string; role?: string; iat?: number };

    // Refresh tokens and owner tokens are not valid for customer routes.
    if (decodedToken.type === 'refresh' || decodedToken.role === 'owner') {
      throw new ApiError(401, 'Invalid access token');
    }

    const user = await prisma.user.findUnique({
      where: { id: decodedToken.id },
      select: {
        id: true,
        email: true,
        name: true,
        avatar: true,
        isVerified: true,
        passwordChangedAt: true,
      },
    });

    // Changing or resetting the password signs out every other device.
    if (!user || issuedBeforePasswordChange(decodedToken.iat, user.passwordChangedAt)) {
      throw new ApiError(401, 'Invalid access token');
    }

    req.user = user;
    next();
  } catch (error) {
    throw new ApiError(401, 'Invalid access token');
  }
});
