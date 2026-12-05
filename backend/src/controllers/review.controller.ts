import { Request, Response } from 'express';
import { reviewService } from '../services/review.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';

export const getProductReviews = asyncHandler(async (req: Request, res: Response) => {
  const { productId } = req.params;
  const { page, limit, sort } = req.query;
  const result = await reviewService.getProductReviews(
    productId as string,
    parseInt(String(page || '1')) || 1,
    parseInt(String(limit || '10')) || 10,
    String(sort || 'recent')
  );
  return res.status(200).json(new ApiResponse(200, result, 'Reviews fetched successfully'));
});

export const createReview = asyncHandler(async (req: Request, res: Response) => {
  const { productId } = req.params;
  const review = await reviewService.createReview(req.user!.id!, productId as string, req.body);
  return res.status(201).json(new ApiResponse(201, review, 'Review created successfully'));
});

export const updateReview = asyncHandler(async (req: Request, res: Response) => {
  const { reviewId } = req.params;
  const review = await reviewService.updateReview(req.user!.id!, reviewId as string, req.body);
  return res.status(200).json(new ApiResponse(200, review, 'Review updated successfully'));
});

export const getMyReview = asyncHandler(async (req: Request, res: Response) => {
  const result = await reviewService.getMyReview(req.user!.id!, req.params.productId as string);
  return res.status(200).json(new ApiResponse(200, result));
});

export const deleteReview = asyncHandler(async (req: Request, res: Response) => {
  const { reviewId } = req.params;
  await reviewService.deleteReview(req.user!.id!, reviewId as string, false);
  return res.status(200).json(new ApiResponse(200, null, 'Review deleted successfully'));
});

/** Staff with the catalog permission can remove abusive or fake reviews. */
export const moderateDeleteReview = asyncHandler(async (req: Request, res: Response) => {
  await reviewService.deleteReview('', req.params.reviewId as string, true);
  return res.status(200).json(new ApiResponse(200, null, 'Review removed'));
});

export const getFeaturedReviews = asyncHandler(async (_req: Request, res: Response) => {
  return res.status(200).json(new ApiResponse(200, await reviewService.getFeaturedReviews(6)));
});
