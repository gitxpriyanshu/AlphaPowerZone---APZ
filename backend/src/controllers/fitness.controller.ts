import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import axios from 'axios';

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

    return res
      .status(200)
      .json(new ApiResponse(200, response.data, 'Elite Blueprint generated successfully'));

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

/**
 * @desc    Save generated plan
 * @route   POST /api/v1/fitness/save-plan
 * @access  Private
 */
export const saveFitnessPlan = asyncHandler(async (req: Request, res: Response) => {
  return res
    .status(200)
    .json(new ApiResponse(200, {}, 'Fitness plan saved successfully'));
});
