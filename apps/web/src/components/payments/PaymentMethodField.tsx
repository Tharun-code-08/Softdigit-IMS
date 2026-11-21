import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { apiData } from '@/lib/api-data';

/**
 * The payment method on the simple receipt and supplier-payment screens (apps plan S15). Once the books
 * are active it is a choice of the books' modes of payment, so the money posts to that mode's account;
 * before that, free text as it always was. The method stays a name on the wire.
 */

export type PaymentMode = { id: string; name: string; type: 'CASH' | 'BANK' | 'GENERAL'; account: { code: string; name: string } };
type Side = 'payments' | 'supplier-payments';

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';

const METHOD_LABELS: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', CHEQUE: 'Cheque', NEFT: 'NEFT', RTGS: 'RTGS', IMPS: 'IMPS', OTHER: 'Other' };

/** A readable method for lists: POS enums like BANK_TRANSFER become "Bank transfer"; mode names and typed text show as entered. */
export function paymentMethodLabel(method: string | null | undefined): string {
  const value = method?.trim();
  if (!value) return '—';
  if (METHOD_LABELS[value]) return METHOD_LABELS[value];
  if (/^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(value)) {
    const words = value.toLowerCase().replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return value;
}

export function usePaymentModes(side: Side) {
  return useQuery({
    queryKey: ['payment-modes', side],
    queryFn: async () => {
      const res = await api.get(`/${side}/modes-of-payment`);
      const data = apiData<PaymentMode[]>(res);
      return Array.isArray(data) ? (data as PaymentMode[]) : [];
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function PaymentMethodField({ side, value, onChange, placeholder }: { side: Side; value: string; onChange: (method: string) => void; placeholder?: string }) {
  const modes = usePaymentModes(side).data ?? [];
  if (!modes.length) {
    return (
      <div className="space-y-2">
        <Label htmlFor={`${side}-method`}>Method</Label>
        <Input id={`${side}-method`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      </div>
    );
  }
  // A method typed before the books were set up still shows, so an edit never loses it.
  const known = modes.some((m) => m.name.toLowerCase() === value.trim().toLowerCase());
  return (
    <div className="space-y-2">
      <Label htmlFor={`${side}-method`}>Paid through</Label>
      <select id={`${side}-method`} className={selectClass} value={known ? modes.find((m) => m.name.toLowerCase() === value.trim().toLowerCase())!.name : value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose how it was paid</option>
        {modes.map((m) => (
          <option key={m.id} value={m.name}>{m.name} · {m.account.code} {m.account.name}</option>
        ))}
        {!known && value ? <option value={value}>{value} (not a mode of payment)</option> : null}
      </select>
    </div>
  );
}

/** Points to Payment entry for what the simple screens don't do (apps plan S15). */
export function PaymentEntryBanner() {
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  if (!usable('accounting') || !hasPermission(user, 'accounting:post')) return null;
  return (
    <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground" data-testid="payment-entry-banner">
      Advance, several invoices or bank charges?{' '}
      <Link to="/accounting/payment-entries/new" className="font-medium text-primary hover:underline">Use Payment entry</Link>
    </p>
  );
}
