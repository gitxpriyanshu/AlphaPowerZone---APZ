import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';

/**
 * Open an order's invoice PDF. The API needs the login token, so the PDF is fetched
 * with axios and shown from a blob URL. The tab is opened before the request so
 * browsers (and phones) don't block it as a pop-up.
 */
export const openInvoice = async (orderId: string) => {
  const win = window.open('', '_blank');
  const loadId = toast.loading('Preparing invoice...');
  try {
    const res = await axiosInstance.get(`/orders/${orderId}/invoice`, { responseType: 'blob' });
    const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
    if (win) {
      win.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = `Invoice-${orderId.slice(-8).toUpperCase()}.pdf`;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    toast.dismiss(loadId);
  } catch (err: any) {
    win?.close();
    let message = 'Could not load the invoice';
    // Error bodies come back as Blob because of responseType: 'blob'.
    try {
      const text = await err?.response?.data?.text?.();
      if (text) message = JSON.parse(text).message || message;
    } catch {
      /* keep default */
    }
    toast.error(message, { id: loadId });
  }
};
