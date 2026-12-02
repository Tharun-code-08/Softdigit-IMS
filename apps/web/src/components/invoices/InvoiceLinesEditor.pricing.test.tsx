import { describe, expect, it, vi } from 'vitest';
import { useEffect, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PricedLine } from '@/hooks/use-pricing';
import type { Product } from '@/hooks/use-products';
import { emptyInvoiceLine, toInvoiceItems, type InvoiceLineDraft } from '@/lib/invoice-lines';
import { InvoiceLinesEditor } from './InvoiceLinesEditor';
import { pickProduct } from '@/test/product-picker';

// B2.1c-2: with a pricing context, lines take the suggested price; credit notes pass none.

const state = { canOverride: true, suggestion: { rate: 15, freeQty: 0, appliedRuleIds: ['rule'] } as Partial<PricedLine> };
vi.mock('@/hooks/use-suggested-prices', () => ({
  NO_SUGGESTIONS: { active: false, suggestions: new Map(), canOverride: false },
  SuggestedPricesFeed: ({ lines, onChange }: { lines: { key: string; productId: string; quantity: number }[]; onChange: (v: unknown) => void }) => {
    const key = JSON.stringify(lines);
    useEffect(() => {
      const parsed = JSON.parse(key) as { key: string; productId: string; quantity: number }[];
      onChange({
        active: true,
        canOverride: state.canOverride,
        suggestions: new Map(parsed.map((l) => [l.key, { key: l.key, productId: l.productId, quantity: l.quantity, baseRate: 19.99, baseSource: { type: 'PRODUCT' }, rate: 15, appliedRuleIds: [], freeQty: 0, ...state.suggestion }])),
      });
    }, [key, onChange]);
    return null;
  },
}));

const products = [{ id: 'p1', productCode: 'RICE-5', description: 'Rice 5 kg', sellingPrice: 19.99, gstRate: 0 }] as unknown as Product[];

function Harness({ onLines, pricing = true }: { onLines?: (lines: InvoiceLineDraft[]) => void; pricing?: boolean }) {
  const [lines, setLines] = useState<InvoiceLineDraft[]>([emptyInvoiceLine()]);
  useEffect(() => {
    onLines?.(lines);
  }, [lines, onLines]);
  return <InvoiceLinesEditor lines={lines} onChange={setLines} products={products} pricing={pricing ? { customerId: 'c1', shopId: 's1' } : undefined} />;
}

const price = () => screen.getByLabelText('Line 1 unit price') as HTMLInputElement;

describe('InvoiceLinesEditor pricing', () => {
  it('fills the suggested price, flags a change by hand, and goes back to the suggestion', async () => {
    state.canOverride = true;
    state.suggestion = { rate: 15, freeQty: 0, appliedRuleIds: ['rule'] };
    render(<Harness />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'RICE-5');
    await screen.findByDisplayValue('15.00');
    expect(screen.getByText('Offer applied')).toBeInTheDocument();
    fireEvent.change(price(), { target: { value: '14' } });
    expect(price().value).toBe('14');
    expect(await screen.findByText(/Suggested 15.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Line 1: use the suggested price' }));
    expect(price().value).toBe('15.00');
  });

  it("keeps the price read-only for a role that can't change it", async () => {
    state.canOverride = false;
    render(<Harness />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'RICE-5');
    await screen.findByDisplayValue('15.00');
    expect(price()).toHaveAttribute('readonly');
  });

  it('offers the free units a rule earns, and sends the free line as free', async () => {
    state.canOverride = true;
    state.suggestion = { rate: 15, freeQty: 1, appliedRuleIds: ['buy10get1'] };
    let latest: InvoiceLineDraft[] = [];
    render(<Harness onLines={(l) => (latest = l)} />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'RICE-5');
    fireEvent.click(await screen.findByRole('button', { name: 'Add 1 free RICE-5' }));
    expect(screen.getByText('Free')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add 1 free RICE-5' })).toBeNull();
    expect(toInvoiceItems(latest)).toEqual([
      expect.objectContaining({ productId: 'p1', unitPrice: 15 }),
      expect.objectContaining({ productId: 'p1', quantity: 1, unitPrice: 0, isFree: true }),
    ]);
  });

  it('leaves the selling price alone without a pricing context (credit notes)', () => {
    render(<Harness pricing={false} />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'RICE-5');
    expect(price().value).toBe('19.99');
    expect(screen.queryByText(/suggested/)).toBeNull();
  });
});
