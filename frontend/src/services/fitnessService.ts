import axiosInstance from '../config/axiosInstance';

export interface SavedPlanSummary {
  id: string;
  goal: string;
  createdAt: string;
  caloriesTarget: number | null;
  proteinG: number | null;
  bmi: number | null;
}

export const fitnessService = {
  /** Generate a plan (the backend calls the AI service, saves the plan and matches products). */
  analyzeProfile: async (data: any) => {
    const response = await axiosInstance.post('/fitness/analyze', data);
    return response.data.data;
  },

  /** Saved plans, newest first. */
  listPlans: async (): Promise<SavedPlanSummary[]> => {
    const response = await axiosInstance.get('/fitness/plans');
    return response.data.data;
  },

  /** One saved plan ('latest' for the newest) with current in-stock product matches. */
  getPlan: async (id: string) => {
    const response = await axiosInstance.get(`/fitness/plans/${encodeURIComponent(id)}`);
    return response.data.data;
  },

  deletePlan: async (id: string) => {
    await axiosInstance.delete(`/fitness/plans/${encodeURIComponent(id)}`);
  },
};
