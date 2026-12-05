import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import axios from 'axios';
import { savePlan, listPlans, getPlan, deletePlan, productsForSupplements } from '../services/fitnessPlan.service.js';

/**
 * @desc    Analyze fitness profile via Python AI Service
 * @route   POST /api/v1/fitness/analyze
 * @access  Private
 */
export const analyzeFitness = asyncHandler(async (req: Request, res: Response) => {
  const profileData = req.body;
  const pythonServiceUrl = process.env.PYTHON_AI_SERVICE_URL || 'http://localhost:8000';
  const apiKey = process.env.AI_SERVICE_API_KEY;

  try {
    let response;
    let attempts = 0;
    const maxAttempts = 3;

    while (attempts < maxAttempts) {
      try {
        response = await axios.post(
          `${pythonServiceUrl}/fitness/analyze`,
          profileData,
          {
            headers: {
              'X-API-Key': apiKey,
              'Content-Type': 'application/json',
            },
            timeout: 120000, // 120s — accounts for Render free tier cold start
          }
        );
        break; // Success
      } catch (err: any) {
        attempts++;

        // These error codes all mean the AI service is waking up from sleep (Render cold start)
        const isWakingUp =
          err.response?.status === 429 ||
          err.code === 'ECONNRESET' ||
          err.code === 'ETIMEDOUT' ||
          err.code === 'ECONNREFUSED' ||
          err.code === 'ECONNABORTED';

        if (isWakingUp && attempts < maxAttempts) {
          const waitSeconds = 20 * attempts; // 20s, 40s — enough for Render cold start
          console.warn(
            `[Fitness Controller] AI service cold start detected. Retrying attempt ${attempts} after ${waitSeconds}s...`
          );
          await new Promise(res => setTimeout(res, waitSeconds * 1000));
        } else {
          throw err;
        }
      }
    }

    if (!response) {
      throw new ApiError(500, 'Failed to get response from AI Service');
    }

    // Save the plan to the customer's account and attach matching in-stock products.
    // Saving is best-effort: a database hiccup must not lose the plan the customer just waited for.
    const data = response.data || {};
    let saved: { id: string; createdAt: Date } | null = null;
    let products = {};
    if (data.metrics && data.plan) {
      try {
        saved = await savePlan(req.user!.id!, profileData || {}, data);
      } catch (e: any) {
        console.error('[Fitness] Could not save plan:', e?.message);
      }
      try {
        products = await productsForSupplements(data.plan.supplements || [], String(profileData?.diet_type || ''));
      } catch (e: any) {
        console.error('[Fitness] Could not match products:', e?.message);
      }
    }

    return res
      .status(200)
      .json(new ApiResponse(200, { ...data, planId: saved?.id ?? null, createdAt: saved?.createdAt ?? new Date(), products }, 'Elite Blueprint generated successfully'));

  } catch (error: any) {
    console.error('AI Service Error:', error.response?.data || error.message);
    const upstream = error.response?.status;
    const detail = error.response?.data?.detail;
    // 422 = invalid input from the user; anything else is our problem (never pass a 401
    // through, the frontend would log the customer out).
    if (upstream === 422 || upstream === 400) {
      throw new ApiError(400, typeof detail === 'string' ? detail : 'Please check your details and try again.');
    }
    throw new ApiError(
      upstream === 503 || upstream === 429 ? 503 : 502,
      typeof detail === 'string' && upstream === 503
        ? detail
        : 'AI service is temporarily unavailable. Please try again in a minute.'
    );
  }
});

/** GET /fitness/plans — the customer's saved plans, newest first (summary only). */
export const getMyPlans = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, await listPlans(req.user!.id!), 'ok'));
});

/** GET /fitness/plans/:id (or /fitness/plans/latest) — full plan with current matching products. */
export const getMyPlan = asyncHandler(async (req: Request, res: Response) => {
  return res.json(new ApiResponse(200, await getPlan(req.user!.id!, String(req.params.id)), 'ok'));
});

/** DELETE /fitness/plans/:id */
export const deleteMyPlan = asyncHandler(async (req: Request, res: Response) => {
  await deletePlan(req.user!.id!, String(req.params.id));
  return res.json(new ApiResponse(200, {}, 'Plan deleted'));
});
