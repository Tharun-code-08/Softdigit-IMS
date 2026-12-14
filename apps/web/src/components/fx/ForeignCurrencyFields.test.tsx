import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { foreignPrefix } from '@/lib/fx-display';
import { BillCurrencyFields, InvoiceCurrencyFields, PaymentRateField, ReceiptRateField } from './ForeignCurrencyFields';
import { changeField } from '@/test/choose';

const access = { usable: true, canRead: true };
const ratesHook = vi.fn();
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => access.usable }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => access.canRead }));
vi.mock('@/hooks/accounting/use-exchange-rates', () => ({
  useCurrencies: (enabled: boolean) => ({
    data: enabled
      ? [
          { code: 'EUR', name: 'Euro', decimals: 2 },
          { code: 'INR', name: 'Indian Rupee', decimals: 2 },
          { code: 'USD', name: 'US Dollar', decimals: 2 },
        ]
      : undefined,
  }),
  useExchangeRates: (...args: unknown[]) => {
    ratesHook(...args);
    return { data: args[1] ? { baseCurrency: 'INR', latest: [{ currency: 'USD', rateDate: '2026-11-15', rate: '83.42', ageDays: 0, stale: false }] } : undefined };
  },
}));

describe('foreign-currency fields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.usable = true;
    access.canRead = true;
  });

  it('picks an invoice currency and, for a foreign one, its rate, with the company rate as the hint', () => {
    const onChange = vi.fn();
    const { rerender } = render(<InvoiceCurrencyFields currency="" rate="" onChange={onChange} />);
    expect(screen.getByLabelText('Invoice currency')).toHaveAttribute('data-value', 'INR');
    expect(screen.queryByLabelText('Invoice exchange rate')).not.toBeInTheDocument();
    changeField(screen.getByLabelText('Invoice currency'), { target: { value: 'USD' } });
    expect(onChange).toHaveBeenCalledWith({ currency: 'USD', rate: '' });
    rerender(<InvoiceCurrencyFields currency="USD" rate="" onChange={onChange} />);
    const rate = screen.getByLabelText('Invoice exchange rate');
    expect(rate).toHaveAttribute('placeholder', '83.42 (company rate of 2026-11-15)');
    fireEvent.change(rate, { target: { value: '83.5' } });
    expect(onChange).toHaveBeenLastCalledWith({ currency: 'USD', rate: '83.5' });
    // Back to the base currency: no currency sent.
    changeField(screen.getByLabelText('Invoice currency'), { target: { value: 'INR' } });
    expect(onChange).toHaveBeenLastCalledWith({ currency: '', rate: '' });
    rerender(<InvoiceCurrencyFields currency="EUR" rate="" onChange={onChange} />);
    expect(screen.getByLabelText('Invoice exchange rate')).toHaveAttribute('placeholder', 'No company rate yet: enter one');
  });

  it('asks a receipt’s rate only for a foreign-currency invoice', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ReceiptRateField invoiceCurrency="INR" invoiceRate={null} rate="" onChange={onChange} />);
    expect(screen.queryByTestId('receipt-rate')).not.toBeInTheDocument();
    // An older invoice that says USD only by the column's old default has no rate: it is in rupees.
    rerender(<ReceiptRateField invoiceCurrency="USD" invoiceRate={null} rate="" onChange={onChange} />);
    expect(screen.queryByTestId('receipt-rate')).not.toBeInTheDocument();
    rerender(<ReceiptRateField invoiceCurrency="USD" invoiceRate="83.42" rate="" onChange={onChange} />);
    expect(screen.getByTestId('receipt-rate')).toHaveTextContent('The amount is in USD; the invoice is at 83.42');
    fireEvent.change(screen.getByLabelText('Receipt exchange rate'), { target: { value: '84' } });
    expect(onChange).toHaveBeenCalledWith('84');
  });

  it('picks a bill’s currency and rate, and asks a supplier payment’s rate only for a foreign-currency bill', () => {
    const onChange = vi.fn();
    render(<BillCurrencyFields currency="USD" rate="" onChange={onChange} />);
    expect(screen.getByLabelText('Bill currency')).toHaveAttribute('data-value', 'USD');
    expect(screen.getByTestId('bill-currency')).toHaveTextContent('the company’s rate on the bill date'.replace('’', "'"));
    fireEvent.change(screen.getByLabelText('Bill exchange rate'), { target: { value: '83.1' } });
    expect(onChange).toHaveBeenLastCalledWith({ currency: 'USD', rate: '83.1' });

    const onRate = vi.fn();
    const { rerender } = render(<PaymentRateField billCurrency={null} billRate={null} rate="" onChange={onRate} />);
    expect(screen.queryByTestId('payment-rate')).not.toBeInTheDocument();
    rerender(<PaymentRateField billCurrency="USD" billRate="83" rate="" onChange={onRate} />);
    expect(screen.getByTestId('payment-rate')).toHaveTextContent('The amount is in USD; the bill is at 83');
    fireEvent.change(screen.getByLabelText('Payment exchange rate'), { target: { value: '84' } });
    expect(onRate).toHaveBeenCalledWith('84');
    // Lists name the currency only on documents with a rate.
    expect([foreignPrefix({ currency: 'USD', fxRateUsed: '83' }), foreignPrefix({ currency: 'USD', fxRateUsed: null }), foreignPrefix({ currency: null, fxRateUsed: null })]).toEqual(['USD ', '', '']);
  });

  it('stays out of the way without the accounting module or permission, and asks nothing of the server', () => {
    access.usable = false;
    const { container } = render(<InvoiceCurrencyFields currency="" rate="" onChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    expect(ratesHook).toHaveBeenCalledWith(undefined, false);
    access.usable = true;
    access.canRead = false;
    render(<ReceiptRateField invoiceCurrency="USD" invoiceRate="83.42" rate="" onChange={vi.fn()} />);
    expect(screen.queryByTestId('receipt-rate')).not.toBeInTheDocument();
  });
});
