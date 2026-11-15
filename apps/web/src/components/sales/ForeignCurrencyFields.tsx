import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCurrencies, useExchangeRates } from '@/hooks/accounting/use-exchange-rates';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** The books' currencies and rates, when the accounting module is on and the user can read it. */
function useFx() {
  const usable = useModuleUsable()('accounting');
  const canRead = hasPermission(useAuthStore((s) => s.user), 'accounting:read');
  const enabled = usable && canRead;
  const currencies = useCurrencies(enabled);
  const rates = useExchangeRates(undefined, enabled);
  return enabled && currencies.data && rates.data ? { currencies: currencies.data, rates: rates.data } : null;
}

/**
 * An invoice's currency and, for a foreign one, its rate to the base currency (accounting roadmap 6.1b). Left
 * blank, the rate is the company's on the invoice date (refused when stale). Shown only with the books' currencies.
 */
export function InvoiceCurrencyFields({ currency, rate, onChange }: { currency: string; rate: string; onChange: (next: { currency: string; rate: string }) => void }) {
  const fx = useFx();
  if (!fx) return null;
  const base = fx.rates.baseCurrency;
  const chosen = currency || base;
  const latest = fx.rates.latest.find((l) => l.currency === chosen);
  return (
    <div className="grid gap-3 md:grid-cols-2" data-testid="invoice-currency">
      <div className="space-y-2">
        <Label htmlFor="invoice-currency">Currency</Label>
        <select id="invoice-currency" aria-label="Invoice currency" className={selectClass} value={chosen} onChange={(e) => onChange({ currency: e.target.value === base ? '' : e.target.value, rate: '' })}>
          {fx.currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </div>
      {chosen !== base ? (
        <div className="space-y-2">
          <Label htmlFor="invoice-rate">
            Rate: 1 {chosen} = {base}
          </Label>
          <Input
            id="invoice-rate"
            aria-label="Invoice exchange rate"
            type="number"
            min="0"
            step="0.0001"
            value={rate}
            onChange={(e) => onChange({ currency: chosen, rate: e.target.value })}
            placeholder={latest ? `${latest.rate} (company rate of ${latest.rateDate})` : 'No company rate yet: enter one'}
          />
          <p className="text-xs text-muted-foreground">Left blank, the company&apos;s rate on the invoice date is used (refused when stale). The books record it in {base}.</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A receipt's rate on a foreign-currency invoice; the difference to the invoice's rate is an exchange gain or loss.
 * Only an invoice with a rate is foreign to the books: older invoices may say USD (the column's old default) while
 * their amounts are in the base currency, and they have none.
 */
export function ReceiptRateField({
  invoiceCurrency,
  invoiceRate,
  rate,
  onChange,
}: {
  invoiceCurrency: string | null | undefined;
  invoiceRate: string | number | null | undefined;
  rate: string;
  onChange: (rate: string) => void;
}) {
  const fx = useFx();
  if (!fx || !invoiceCurrency || invoiceRate == null || invoiceCurrency === fx.rates.baseCurrency) return null;
  const base = fx.rates.baseCurrency;
  const latest = fx.rates.latest.find((l) => l.currency === invoiceCurrency);
  return (
    <div className="space-y-2" data-testid="receipt-rate">
      <Label htmlFor="receipt-rate">
        Rate: 1 {invoiceCurrency} = {base}
      </Label>
      <Input
        id="receipt-rate"
        aria-label="Receipt exchange rate"
        type="number"
        min="0"
        step="0.0001"
        value={rate}
        onChange={(e) => onChange(e.target.value)}
        placeholder={latest ? `${latest.rate} (company rate of ${latest.rateDate})` : 'No company rate yet: enter one'}
      />
      <p className="text-xs text-muted-foreground">
        The amount is in {invoiceCurrency}; the invoice is at {Number(invoiceRate)}. The difference from the invoice&apos;s rate is booked as an exchange gain or loss.
      </p>
    </div>
  );
}
