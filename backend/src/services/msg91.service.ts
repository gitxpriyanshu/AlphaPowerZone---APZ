import axios from 'axios';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * MSG91 senders (docs.msg91.com):
 * - SMS:      POST {base}/flow  { template_id, recipients: [{ mobiles, VAR1.. }] }  (DLT-approved template)
 * - WhatsApp: POST {base}/whatsapp/whatsapp-outbound-message/bulk  (pre-approved template, body_1..n variables)
 * Both authenticate with the `authkey` header.
 */

const http = axios.create({ baseURL: env.MSG91_BASE_URL, timeout: 15_000 });
const headers = () => ({ authkey: env.MSG91_AUTHKEY!, accept: 'application/json', 'content-type': 'application/json' });

/** Indian 10-digit mobile -> "91XXXXXXXXXX". */
export const toMsisdn = (mobile: string) => `91${mobile.replace(/\D/g, '').slice(-10)}`;

const fail = (what: string, e: any): never => {
  const msg = e?.response?.data?.message || e?.response?.data?.errors || e?.message || 'request failed';
  throw new ApiError(502, `${what}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 300));
};

export const isSmsOtpConfigured = () => !!(env.MSG91_AUTHKEY && env.MSG91_OTP_TEMPLATE_ID);

/** Send a DLT SMS template. Variables are passed under the names the template uses. */
export const sendSmsTemplate = async (templateId: string, mobile: string, vars: Record<string, string>) => {
  if (!env.MSG91_AUTHKEY) throw new ApiError(503, 'SMS is not configured');
  try {
    const { data } = await http.post('/flow', { template_id: templateId, short_url: '0', recipients: [{ mobiles: toMsisdn(mobile), ...vars }] }, { headers: headers() });
    if (data?.type && data.type !== 'success') throw new Error(data.message || 'not accepted');
    return data;
  } catch (e) {
    return fail('SMS', e);
  }
};

export const isWhatsAppConfigured = () => !!(env.MSG91_AUTHKEY && env.MSG91_WA_NUMBER);

/** Send an approved WhatsApp template with positional body variables ({{1}}, {{2}}, ...). */
export const sendWhatsAppTemplate = async (template: string, mobile: string, bodyVars: string[]) => {
  if (!isWhatsAppConfigured()) throw new ApiError(503, 'WhatsApp is not configured');
  const components = Object.fromEntries(
    bodyVars.map((v, i) => [`body_${i + 1}`, { type: 'text', value: String(v).replace(/\s+/g, ' ').slice(0, 900) }])
  );
  try {
    const { data } = await http.post(
      '/whatsapp/whatsapp-outbound-message/bulk/',
      {
        integrated_number: env.MSG91_WA_NUMBER,
        content_type: 'template',
        payload: {
          type: 'template',
          template: {
            name: template,
            language: { code: env.WA_TPL_LANGUAGE, policy: 'deterministic' },
            to_and_components: [{ to: [toMsisdn(mobile)], components }],
          },
        },
      },
      { headers: headers() }
    );
    if (data?.hasError || data?.status === 'fail') throw new Error(JSON.stringify(data.errors || data.data));
    return data;
  } catch (e) {
    return fail('WhatsApp', e);
  }
};
