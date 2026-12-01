import axiosInstance from '@config/axiosInstance';

export interface DeliveryCheck {
  configured: boolean;
  pincode?: string;
  serviceable?: boolean;
  codAvailable?: boolean;
  etaDays?: number | null;
  etd?: string | null;
  error?: boolean;
}

/** Ask the courier (via our API) whether a PIN is serviceable and if COD is offered. */
export const checkDelivery = async (pincode: string, opts: { cod?: boolean; weightGrams?: number } = {}): Promise<DeliveryCheck> => {
  const { data } = await axiosInstance.get('/logistics/serviceability', {
    params: { pincode, cod: opts.cod ? 1 : 0, weight: opts.weightGrams },
  });
  return data.data;
};

const PIN_KEY = 'apz_last_pincode';
export const rememberedPincode = () => {
  try {
    return localStorage.getItem(PIN_KEY) || '';
  } catch {
    return '';
  }
};
export const rememberPincode = (pin: string) => {
  try {
    localStorage.setItem(PIN_KEY, pin);
  } catch {
    /* private mode */
  }
};
