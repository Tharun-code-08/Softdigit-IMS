import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCurrencies, useExchangeRates } from '@/hooks/accounting/use-exchange-rates';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';

type Money = string | number;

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
 * A document's currency and, for a foreign one, its rate to the base currency (accounting roadmap 6.1b invoices, 6.1c
 * bills). Left blank, the rate is the company's on the document's date (refused when stale). Shown only with the
 * books' currencies.
 */
export function DocumentCurrencyFields({
  noun,
  currency,
  rate,
  onChange,
}: {
  noun: 'Invoice' | 'Bill';
  currency: string;
  rate: string;
  onChange: (next: { currency: string; rate: string }) => void;
}) {
  const fx = useFx();
  if (!fx) return null;
  const base = fx.rates.baseCurrency;
  const chosen = currency || base;
  const latest = fx.rates.latest.find((l) => l.currency === chosen);
  const key = noun.toLowerCase();
  return (
    <div className="grid gap-3 md:grid-cols-2" data-testid={`${key}-currency`}>
      <div className="space-y-2">
        <Label htmlFor={`${key}-currency`}>Currency</Label>
        <select id={`${key}-currency`} aria-label={`${noun} currency`} className={selectClass} value={chosen} onChange={(e) => onChange({ currency: e.target.value === base ? '' : e.target.value, rate: '' })}>
          {fx.currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </div>
      {chosen !== base ? (
        <div className="space-y-2">
          <Label htmlFor={`${key}-rate`}>
            Rate: 1 {chosen} = {base}
          </Label>
          <Input
            id={`${key}-rate`}
            aria-label={`${noun} exchange rate`}
            type="number"
            min="0"
            step="0.0001"
            value={rate}
            onChange={(e) => onChange({ currency: chosen, rate: e.target.value })}
            placeholder={latest ? `${latest.rate} (company rate of ${latest.rateDate})` : 'No company rate yet: enter one'}
          />
          <p className="text-xs text-muted-foreground">
            Left blank, the company&apos;s rate on the {key} date is used (refused when stale). The books record it in {base}.
          </p>
        </div>
      ) : null}
    </div>
  );
}

export const InvoiceCurrencyFields = (props: Omit<Parameters<typeof DocumentCurrencyFields>[0], 'noun'>) => <DocumentCurrencyFields noun="Invoice" {...props} />;
export const BillCurrencyFields = (props: Omit<Parameters<typeof DocumentCurrencyFields>[0], 'noun'>) => <DocumentCurrencyFields noun="Bill" {...props} />;

/**
 * The rate of a receipt on a foreign-currency invoice, or of a payment on a foreign-currency bill; the difference to the
 * document's rate is an exchange gain or loss. Only a document with a rate is foreign to the books.
 */
export function SettlementRateField({
  noun,
  documentNoun,
  documentCurrency,
  documentRate,
  rate,
  onChange,
}: {
  noun: 'Receipt' | 'Payment';
  documentNoun: 'invoice' | 'bill';
  documentCurrency: string | null | undefined;
  documentRate: Money | null | undefined;
  rate: string;
  onChange: (rate: string) => void;
}) {
  const fx = useFx();
  if (!fx || !documentCurrency || documentRate == null || documentCurrency === fx.rates.baseCurrency) return null;
  const base = fx.rates.baseCurrency;
  const latest = fx.rates.latest.find((l) => l.currency === documentCurrency);
  const key = noun.toLowerCase();
  return (
    <div className="space-y-2" data-testid={`${key}-rate`}>
      <Label htmlFor={`${key}-rate`}>
        Rate: 1 {documentCurrency} = {base}
      </Label>
      <Input
        id={`${key}-rate`}
        aria-label={`${noun} exchange rate`}
        type="number"
        min="0"
        step="0.0001"
        value={rate}
        onChange={(e) => onChange(e.target.value)}
        placeholder={latest ? `${latest.rate} (company rate of ${latest.rateDate})` : 'No company rate yet: enter one'}
      />
      <p className="text-xs text-muted-foreground">
        The amount is in {documentCurrency}; the {documentNoun} is at {Number(documentRate)}. The difference from the {documentNoun}&apos;s rate is booked as an exchange gain or loss.
      </p>
    </div>
  );
}

export function ReceiptRateField({ invoiceCurrency, invoiceRate, rate, onChange }: { invoiceCurrency: string | null | undefined; invoiceRate: Money | null | undefined; rate: string; onChange: (rate: string) => void }) {
  return <SettlementRateField noun="Receipt" documentNoun="invoice" documentCurrency={invoiceCurrency} documentRate={invoiceRate} rate={rate} onChange={onChange} />;
}

export function PaymentRateField({ billCurrency, billRate, rate, onChange }: { billCurrency: string | null | undefined; billRate: Money | null | undefined; rate: string; onChange: (rate: string) => void }) {
  return <SettlementRateField noun="Payment" documentNoun="bill" documentCurrency={billCurrency} documentRate={billRate} rate={rate} onChange={onChange} />;
}
