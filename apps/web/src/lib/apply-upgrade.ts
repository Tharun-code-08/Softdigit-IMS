import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';

export type PaidOrder = { orderId: string; paymentId: string; signature: string };

/**
 * Applies a paid order to the signed-in workspace. The money is already taken at this point, so a transient failure
 * (network, 5xx) is retried; the API treats a repeat as success.
 */
export async function applyPaidUpgrade(payload: PaidOrder, queryClient: QueryClient): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await api.post('/billing/upgrade', {
        razorpay_order_id: payload.orderId,
        razorpay_payment_id: payload.paymentId,
        razorpay_signature: payload.signature,
      });
      await queryClient.invalidateQueries({ queryKey: ['billing'] });
      return;
    } catch (err) {
      lastError = err;
      const status = (err as { response?: { status?: number } }).response?.status;
      // 4xx (other than timeouts) won't succeed on retry.
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) break;
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
  throw new Error(
    `${getApiErrorMessage(lastError, 'Upgrade failed')}. Your payment is safe — contact support with payment ${payload.paymentId} and we will apply it.`,
  );
}
