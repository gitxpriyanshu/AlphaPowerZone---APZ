import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fitnessService, type SavedPlanSummary } from '../services/fitnessService';
import toast from 'react-hot-toast';

export const useFitnessAnalysis = () => {
  const [step, setStep] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [results, setResults] = useState<any>(null);
  const [savedPlans, setSavedPlans] = useState<SavedPlanSummary[]>([]);
  const [searchParams, setSearchParams] = useSearchParams();
  
  const [formData, setFormData] = useState({
    height_cm: 175,
    weight_kg: 70,
    age: 25,
    gender: 'male',
    goal: 'muscle_gain',
    workout_days_per_week: 4,
    activity_level: 'moderately_active',
    fitness_experience: 'intermediate',
    preferred_workout_type: 'gym',
    diet_type: 'non_vegetarian',
    available_equipment: ['full_gym'],
    health_conditions: [],
    workout_time: 'Evening',
    workout_specific_time: '18:00',
  });

  const refreshSavedPlans = useCallback(() => {
    fitnessService.listPlans().then(setSavedPlans).catch(() => setSavedPlans([]));
  }, []);

  /** Open a saved plan (from the profile page or the "your last plan" banner). */
  const loadPlan = useCallback(async (id: string) => {
    setIsLoading(true);
    setLoadingMessage('Opening your saved plan...');
    try {
      const data = await fitnessService.getPlan(id);
      if (data.input) setFormData((prev) => ({ ...prev, ...data.input }));
      setResults(data);
      window.scrollTo({ top: 0 });
    } catch {
      // the API error toast already explains what went wrong
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSavedPlans();
    const planId = searchParams.get('plan');
    if (planId) loadPlan(planId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const updateFormData = (data: Partial<typeof formData>) => {
    setFormData(prev => ({ ...prev, ...data }));
  };

  const nextStep = () => setStep(s => Math.min(s + 1, 5));
  const prevStep = () => setStep(s => Math.max(s - 1, 1));

  const runAnalysis = async () => {
    if (isLoading) return;
    setIsLoading(true);
    
    const messages = [
      "Analyzing body metrics...",
      "Calculating optimal calorie targets...",
      "Generating personalized workout plan...",
      "Crafting high-performance diet plan...",
      "Recommending elite supplements...",
      "Finalizing your APZ blueprint..."
    ];

    let msgIndex = 0;
    const msgInterval = setInterval(() => {
      if (msgIndex < messages.length) {
        setLoadingMessage(messages[msgIndex]);
        msgIndex++;
      }
    }, 2000);

    try {
      const data = await fitnessService.analyzeProfile(formData);
      setResults(data);
      clearInterval(msgInterval);
      toast.success(data?.planId ? 'Your plan is ready and saved to your account' : 'Your Elite Blueprint is Ready!');
      refreshSavedPlans();
    } catch (error: any) {
      clearInterval(msgInterval);
      const status = error.response?.status;
      if (status === 429 || status === 503) {
        toast.error('Our AI is processing many requests right now. Please try again in 60 seconds.');
      } else if (status === 500) {
        toast.error('Something went wrong. Please try again.');
      } else {
        toast.error('Could not generate your blueprint. Please try again in a moment.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const reset = () => {
    setResults(null);
    setStep(1);
    if (searchParams.get('plan')) setSearchParams({}, { replace: true });
  };

  return {
    step,
    setStep,
    formData,
    updateFormData,
    nextStep,
    prevStep,
    isLoading,
    loadingMessage,
    results,
    runAnalysis,
    reset,
    savedPlans,
    loadPlan,
  };
};
