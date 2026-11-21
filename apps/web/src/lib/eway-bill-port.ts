import type { EwayBill } from '@/hooks/use-eway-bills';
import { formatPlaceOfSupply } from '@/lib/gst-states';

/**
 * Where an export's goods go (slice 9.3b): the port of export, not the buyer abroad who is the consignee. The bill is
 * made out to state 99 (other countries); the port's state is the one the goods actually go to. Null for other bills.
 */
export function exportPortOf(bill: Pick<EwayBill, 'subType' | 'toAddress1' | 'toPlace' | 'toPincode' | 'actualToStateCode'>): string | null {
  if (bill.subType !== 'EXPORT') return null;
  const place = [bill.toPlace, bill.toPincode].filter(Boolean).join(' ');
  const parts = [bill.toAddress1, place, formatPlaceOfSupply(bill.actualToStateCode)].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}
