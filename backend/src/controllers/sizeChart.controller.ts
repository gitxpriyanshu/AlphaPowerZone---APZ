import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { sizeChartSchema, sizeChartService } from '../services/sizeChart.service.js';

const parse = (body: unknown) => {
  const r = sizeChartSchema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues[0]?.message || 'Check the size chart');
  return r.data;
};

export const listSizeCharts = asyncHandler(async (_req: Request, res: Response) => {
  res.json(new ApiResponse(200, await sizeChartService.list()));
});

export const createSizeChart = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(new ApiResponse(201, await sizeChartService.create(parse(req.body)), 'Size chart saved'));
});

export const updateSizeChart = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await sizeChartService.update(String(req.params.id), parse(req.body)), 'Size chart saved'));
});

export const deleteSizeChart = asyncHandler(async (req: Request, res: Response) => {
  await sizeChartService.remove(String(req.params.id));
  res.json(new ApiResponse(200, null, 'Size chart deleted'));
});
