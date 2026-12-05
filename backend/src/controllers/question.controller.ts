import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { questionService } from '../services/question.service.js';

const id = (req: Request, key = 'id') => String(req.params[key]);

/** GET /questions/product/:productId?page&limit&q: answered questions. */
export const listProductQuestions = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await questionService.listPublic(id(req, 'productId'), req.query)));
});

/** GET /questions/product/:productId/mine: the customer's own questions, waiting ones too. */
export const listMyQuestions = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await questionService.listMine(req.user!.id!, id(req, 'productId'))));
});

/** POST /questions/product/:productId { question } */
export const askQuestion = asyncHandler(async (req: Request, res: Response) => {
  const q = await questionService.ask(req.user!.id!, id(req, 'productId'), req.body.question);
  res.status(201).json(new ApiResponse(201, q, "Thanks! We'll answer soon and email you."));
});

/** DELETE /questions/:id: take back your own unanswered question. */
export const deleteMyQuestion = asyncHandler(async (req: Request, res: Response) => {
  await questionService.removeMine(req.user!.id!, id(req));
  res.json(new ApiResponse(200, null, 'Question removed'));
});

/** GET /questions/admin?status&q&page */
export const listAdminQuestions = asyncHandler(async (req: Request, res: Response) => {
  res.json(new ApiResponse(200, await questionService.listAdmin(req.query)));
});

/** GET /questions/admin/count: waiting questions (dashboard badge). */
export const pendingQuestionCount = asyncHandler(async (_req: Request, res: Response) => {
  res.json(new ApiResponse(200, { pending: await questionService.pendingCount() }));
});

/** PATCH /questions/admin/:id { answer?, status? } */
export const answerQuestion = asyncHandler(async (req: Request, res: Response) => {
  const q = await questionService.answer(id(req), req.owner?.id, req.body);
  res.json(new ApiResponse(200, q, q.status === 'HIDDEN' ? 'Question hidden' : 'Answer saved'));
});

/** DELETE /questions/admin/:id */
export const deleteQuestion = asyncHandler(async (req: Request, res: Response) => {
  await questionService.removeAdmin(id(req));
  res.json(new ApiResponse(200, null, 'Question deleted'));
});
