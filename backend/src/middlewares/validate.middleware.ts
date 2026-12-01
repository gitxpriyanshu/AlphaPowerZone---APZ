import { Request, Response, NextFunction } from 'express';
import { ZodSchema, ZodError } from 'zod';
import { ApiError } from '../utils/ApiError.js';

/**
 * Validate request with a Zod schema shaped like { body, query, params }.
 * The parsed body replaces req.body, so unknown fields are dropped and
 * coercions (e.g. "2" -> 2) are applied before the controller runs.
 */
export const validate = (schema: ZodSchema) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed: any = await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      });
      if (parsed && parsed.body !== undefined) {
        req.body = parsed.body;
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const errors = error.issues.map((err) => ({
          field: err.path[err.path.length - 1],
          message: err.message,
        }));
        next(new ApiError(400, errors[0]?.message || 'Validation failed', errors));
      } else {
        next(error);
      }
    }
  };
};
