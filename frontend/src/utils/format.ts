/**
 * Formats a number as currency (USD)
 */
export const formatCurrency = (amount: number): string => {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount);
};

/**
 * Formats a date string
 */
export const formatDate = (date: string | Date): string => {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(date));
};

/**
 * Calculates BMI
 */
export const calculateBMI = (weight: number, height: number): number => {
  const heightInMeters = height / 100;
  return parseFloat((weight / (heightInMeters * heightInMeters)).toFixed(1));
};

/**
 * BMI Category helper
 */
export const getBMICategory = (bmi: number): string => {
  if (bmi < 18.5) return 'Underweight';
  if (bmi < 25) return 'Normal';
  if (bmi < 30) return 'Overweight';
  return 'Obese';
};

/**
 * Estimated delivery window, e.g. "Dec 4 – Dec 8".
 * Keep minDays/maxDays in line with deliveryDays in constants/business.ts ("3–7 business days").
 */
export const formatDeliveryEstimate = (from: string | Date = new Date(), minDays = 3, maxDays = 7): string => {
  const fmt = new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric' });
  const start = new Date(from);
  const add = (days: number) => new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
  return `${fmt.format(add(minDays))} – ${fmt.format(add(maxDays))}`;
};
