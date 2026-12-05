import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { ApiError } from '../utils/ApiError.js';
import { reportError } from '../config/monitoring.js';

/** Prisma error codes caused by bad input (wrong id format, missing related record, value too long...). */
const BAD_INPUT_CODES = new Set(['P2000', 'P2003', 'P2005', 'P2006', 'P2007', 'P2009', 'P2011', 'P2012', 'P2019', 'P2020', 'P2023']);

/**
 * Global Error Handler Middleware.
 * Known errors keep their message; unexpected errors are logged and the customer
 * gets a generic message (no database or stack details leak in production).
 */
const errorMiddleware = (err: any, req: Request, res: Response, _next: NextFunction) => {
  let error: ApiError;

  if (err instanceof ApiError) {
    error = err;
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = String((err.meta as any)?.target ?? '');
      error = new ApiError(
        409,
        target.includes('sku') ? 'This SKU is already used by another product or variant'
          : target.includes('slug') || target.includes('name') ? 'An item with this name already exists'
          : 'This record already exists'
      );
    }
    else if (err.code === 'P2025') error = new ApiError(404, 'Record not found');
    else if (BAD_INPUT_CODES.has(err.code)) error = new ApiError(400, 'Request could not be processed');
    // Database unreachable, connection pool exhausted, timeouts, write conflicts: our side, retryable.
    else error = new ApiError(503, 'We are having a temporary problem. Please try again in a moment.');
  } else if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientUnknownRequestError ||
    err instanceof Prisma.PrismaClientRustPanicError
  ) {
    error = new ApiError(503, 'We are having a temporary problem. Please try again in a moment.');
  } else if (err?.type === 'entity.too.large') {
    error = new ApiError(413, 'Request is too large');
  } else if (err?.type === 'entity.parse.failed') {
    error = new ApiError(400, 'Invalid JSON body');
  } else {
    const statusCode = Number(err?.statusCode) || 500;
    error = new ApiError(statusCode, err?.message || 'Something went wrong', err?.errors || [], err?.stack);
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (error.statusCode >= 500) {
    console.error(`[Error] ${req.method} ${req.originalUrl.split('?')[0]}:`, err);
    reportError(err, {
      tags: { method: req.method, path: req.originalUrl.split('?')[0] },
      userId: req.user?.id,
    });
  }

  return res.status(error.statusCode).json({
    statusCode: error.statusCode,
    success: false,
    data: null,
    message: isProd && error.statusCode >= 500 && !(err instanceof ApiError) ? 'Something went wrong. Please try again.' : error.message,
    errors: error.errors,
    ...(!isProd ? { stack: err?.stack } : {}),
  });
};

export { errorMiddleware };
