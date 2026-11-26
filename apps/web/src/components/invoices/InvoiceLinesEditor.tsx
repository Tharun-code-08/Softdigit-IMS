import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { FreeOffers, SuggestedPrice } from '@/components/pricing/SuggestedPrice';
import { Button } from '@/components/ui/button';
import { XCircle } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import type { Product } from '@/hooks/use-products';
import { NO_SUGGESTIONS, SuggestedPricesFeed, type PricingContext, type SuggestedPrices } from '@/hooks/use-suggested-prices';
import { emptyInvoiceLine, estimateInvoice, estimateLine, formatPaise, type InvoiceLineDraft } from '@/lib/invoice-lines';
import { applySuggestions, freeOffers, isOffSuggestion, lineRate, suggestionRequest } from '@/lib/line-suggestions';
import { LineUnitSelect } from '@/components/goods-receipts/LineUnitSelect';
import { VariantGridDialog } from '@/components/products/VariantGridDialog';
import { placeVariantLines, type VariantPick } from '@/lib/variant-lines';

/**
 * B3.2c: the lines after picking a template's variants on the line with `key`: each at the variant's price, with
 * GST left on Auto (the server applies the variant's HSN rate, else its own).
 */
export function withInvoiceVariantLines(lines: InvoiceLineDraft[], key: number, template: Product, picks: VariantPick[], products: Product[]): InvoiceLineDraft[] {
  return placeVariantLines(
    lines,
    lines.findIndex((l) => l.key === key),
    picks,
    {
      existing: (line, variantId) => line.productId === variantId && !line.isFree && (line.uomFactor ?? 1) === 1,
      add: (line, quantity) => ({ ...line, quantity: String((Number(line.quantity) || 0) + quantity) }),
      make: (variant, quantity) => {
        const catalog = products.find((p) => p.id === variant.id) ?? template;
        return {
          ...emptyInvoiceLine(),
          productId: variant.id,
          description: variant.description,
          quantity: String(quantity),
          unitPrice: String(Number(variant.sellingPrice)),
          uom: catalog.uom,
          uomFactor: 1,
          productGstRate: (catalog.effectiveGstRate ?? catalog.gstRate) != null ? String(catalog.effectiveGstRate ?? catalog.gstRate) : '',
        };
      },
      empty: emptyInvoiceLine,
    },
  );
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';

/**
 * Invoice lines: a product (or a description), quantity, price, discount and GST %, with a running preview of the
 * totals. With `servicePeriods` (accounting 6.4a), a line can take a service period: its revenue is then deferred and
 * recognized month by month.
 */
export function InvoiceLinesEditor({
  lines,
  onChange,
  products,
  servicePeriods = false,
  withoutTax = false,
  documentNoun = 'invoice',
  totalLabel = 'Total (estimate)',
  pricing,
  units = false,
}: {
  lines: InvoiceLineDraft[];
  /** A state setter: changes are applied to the latest lines, so quick successive edits never overwrite each other. */
  onChange: Dispatch<SetStateAction<InvoiceLineDraft[]>>;
  products: Product[];
  servicePeriods?: boolean;
  /** An export or SEZ supply under a letter of undertaking (slice 9.3): the rates stay, but no GST is charged. */
  withoutTax?: boolean;
  /** What the lines belong to, for the helper text (e.g. "credit note"). */
  documentNoun?: string;
  totalLabel?: string;
  /** B2.1c-2: the document's customer, shop and date, so lines take the suggested price. Left out on credit notes. */
  pricing?: PricingContext;
  /** B3.1c-2: lines can be in a product's other units (invoices; credit notes stay in the stock unit). */
  units?: boolean;
}) {
  const set = (key: number, patch: Partial<InvoiceLineDraft>) => onChange((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const request = useMemo(() => suggestionRequest(lines), [lines]);
  const [priced, setPriced] = useState<SuggestedPrices>(NO_SUGGESTIONS);
  const { active, suggestions, canOverride } = pricing ? priced : NO_SUGGESTIONS;
  // Fill suggested prices when they arrive; only then, so a caller's new onChange each render never loops.
  const latest = useRef({ lines, onChange });
  latest.current = { lines, onChange };
  useEffect(() => {
    if (!suggestions.size || !applySuggestions(latest.current.lines, suggestions)) return;
    latest.current.onChange((current) => applySuggestions(current, suggestions) ?? current);
  }, [suggestions]);
  const offers = active ? freeOffers(lines, suggestions) : [];
  // B3.2c: a template opens its grid; the variants picked take its line's place.
  const [grid, setGrid] = useState<{ key: number; template: Product } | null>(null);
  const addVariants = (key: number, template: Product, picks: VariantPick[]) =>
    onChange((current) => withInvoiceVariantLines(current, key, template, picks, products));
  const pickProduct = (key: number, productId: string) => {
    const product = products.find((p) => p.id === productId);
    if (product?.isTemplate) {
      setGrid({ key, template: product });
      return;
    }
    set(key, {
      productId,
      description: product?.description ?? '',
      unitPrice: product ? String(product.sellingPrice ?? '') : '',
      priceManual: false,
      isFree: false,
      uom: product?.uom ?? '',
      uomFactor: 1,
      // Left blank so the server applies the HSN code's rate (GST setup), else the product's own.
      gstRate: '',
      productGstRate: (product?.effectiveGstRate ?? product?.gstRate) != null ? String(product?.effectiveGstRate ?? product?.gstRate) : '',
    });
  };
  // MRP pricing (the company's basis): totals are price × quantity, GST worked back out of them.
  const pricesIncludeTax = usePricesIncludeTax();
  const estimated = estimateInvoice(lines, pricesIncludeTax);
  // No tax charged (letter of undertaking): an exclusive price stays its taxable value; an MRP stays the price.
  const totals = withoutTax ? { ...estimated, tax: 0, taxable: estimated.total - (pricesIncludeTax ? 0 : estimated.tax), total: pricesIncludeTax ? estimated.total : estimated.taxable } : estimated;
  const lineTotal = (line: InvoiceLineDraft) => {
    const e = estimateLine(line, pricesIncludeTax);
    return withoutTax && !pricesIncludeTax ? e.taxable : e.total;
  };
  const numeric = (v: string) => v.replace(/[^\d.]/g, '');
  // B3.1c-2: a suggestion per stock unit, in the line's unit.
  const scaled = <S extends { rate: number }>(line: InvoiceLineDraft, s: S | undefined) => (s ? { ...s, rate: lineRate(line, s) } : undefined);

  return (
    <div className="space-y-2">
      {pricing ? <SuggestedPricesFeed ctx={pricing} lines={request} onChange={setPriced} /> : null}
      <VariantGridDialog
        template={grid?.template ?? null}
        shopId={pricing?.shopId}
        onClose={() => setGrid(null)}
        onAdd={(picks) => {
          if (grid) addVariants(grid.key, grid.template, picks);
        }}
      />
      <div className="relative overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[52rem] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-2 py-2 font-medium">Product or description</th>
              <th className="w-20 px-2 py-2 font-medium">Qty</th>
              {units ? <th className="w-24 px-2 py-2 font-medium">Unit</th> : null}
              <th className="w-28 px-2 py-2 font-medium">Unit price</th>
              <th className="w-24 px-2 py-2 font-medium">Discount</th>
              <th className="w-20 px-2 py-2 font-medium">GST %</th>
              <th className="w-28 px-2 py-2 text-right font-medium">Amount</th>
              <th className="w-10 px-2 py-2">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={line.key} className="border-b border-border/60 align-top last:border-0">
                <td className="px-2 py-2">
                  <select aria-label={`Line ${index + 1} product`} className={selectClass} value={line.productId} onChange={(e) => pickProduct(line.key, e.target.value)}>
                    <option value="">No product (service or other)</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.productCode} · {p.description}
                        {p.isTemplate ? ' · pick variants' : ''}
                      </option>
                    ))}
                  </select>
                  <Input
                    aria-label={`Line ${index + 1} description`}
                    className="mt-1 h-8 text-xs"
                    placeholder={line.productId ? 'Description (optional)' : 'Description'}
                    maxLength={300}
                    value={line.description}
                    onChange={(e) => set(line.key, { description: e.target.value })}
                  />
                  {servicePeriods ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground" title="A service over a period: its revenue is deferred and recognized month by month">
                      <span>Service</span>
                      <Input aria-label={`Line ${index + 1} service start`} type="date" className="h-8 w-36 text-xs" value={line.serviceStart ?? ''} onChange={(e) => set(line.key, { serviceStart: e.target.value })} />
                      <span>to</span>
                      <Input aria-label={`Line ${index + 1} service end`} type="date" className="h-8 w-36 text-xs" value={line.serviceEnd ?? ''} onChange={(e) => set(line.key, { serviceEnd: e.target.value })} />
                    </div>
                  ) : null}
                </td>
                <td className="px-2 py-2">
                  <Input aria-label={`Line ${index + 1} quantity`} inputMode="decimal" value={line.quantity} onChange={(e) => set(line.key, { quantity: numeric(e.target.value) })} />
                </td>
                {units ? (
                  <td className="px-2 py-2">
                    {line.productId ? (
                      <LineUnitSelect
                        productId={line.productId}
                        uom={line.uom || products.find((p) => p.id === line.productId)?.uom || ''}
                        quantity={Number(line.quantity) || 0}
                        rate={Number(line.unitPrice) || 0}
                        label={`Line ${index + 1} unit`}
                        defaultFor="sales"
                        onChange={(uom, rate, factor) => set(line.key, { uom, uomFactor: factor, ...(line.unitPrice.trim() !== '' ? { unitPrice: String(rate) } : {}) })}
                      />
                    ) : null}
                  </td>
                ) : null}
                <td className="px-2 py-2">
                  {line.isFree ? (
                    <p className="pt-2 text-right text-sm font-medium text-emerald-700 dark:text-emerald-400">Free</p>
                  ) : (
                    <>
                      <Input
                        aria-label={`Line ${index + 1} unit price`}
                        inputMode="decimal"
                        className="text-right"
                        value={line.unitPrice}
                        readOnly={active && Boolean(suggestions.get(String(index))) && !canOverride}
                        title={active && !canOverride ? 'Your role uses the suggested price' : undefined}
                        onChange={(e) => set(line.key, { unitPrice: numeric(e.target.value), priceManual: true })}
                      />
                      <SuggestedPrice
                        suggestion={scaled(line, suggestions.get(String(index)))}
                        off={isOffSuggestion(line, suggestions.get(String(index)))}
                        label={`Line ${index + 1}`}
                        onUse={() => set(line.key, { unitPrice: scaled(line, suggestions.get(String(index)))!.rate.toFixed(2), priceManual: false })}
                      />
                    </>
                  )}
                </td>
                <td className="px-2 py-2">
                  <Input aria-label={`Line ${index + 1} discount`} inputMode="decimal" className="text-right" value={line.discountAmount} onChange={(e) => set(line.key, { discountAmount: numeric(e.target.value) })} />
                </td>
                <td className="px-2 py-2">
                  <Input
                    aria-label={`Line ${index + 1} GST %`}
                    inputMode="decimal"
                    placeholder={line.productId ? 'Auto' : '0'}
                    title="Blank: the HSN code's rate (GST setup), else the product's own"
                    value={line.gstRate}
                    onChange={(e) => set(line.key, { gstRate: numeric(e.target.value) })}
                  />
                </td>
                <td className="px-2 py-2 pt-4 text-right tabular-nums">{formatPaise(lineTotal(line))}</td>
                <td className="px-2 py-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={`Remove line ${index + 1}`}
                    disabled={lines.length <= 1}
                    onClick={() => onChange((current) => current.filter((l) => l.key !== line.key))}
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Button type="button" variant="outline" size="sm" onClick={() => onChange((current) => [...current, emptyInvoiceLine()])}>
            Add line
          </Button>
          <FreeOffers
            offers={offers}
            products={products}
            onAdd={(offer) => {
              const product = products.find((p) => p.id === offer.productId);
              onChange((current) => [
                ...current,
                { ...emptyInvoiceLine(), productId: offer.productId, description: product?.description ?? '', quantity: String(offer.quantity), unitPrice: '0', isFree: true, productGstRate: (product?.effectiveGstRate ?? product?.gstRate) != null ? String(product?.effectiveGstRate ?? product?.gstRate) : '' },
              ]);
            }}
          />
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-6 text-sm" data-testid="invoice-estimate">
          <dt className="text-muted-foreground">Taxable value</dt>
          <dd className="text-right tabular-nums">{formatPaise(totals.taxable)}</dd>
          <dt className="text-muted-foreground">GST</dt>
          <dd className="text-right tabular-nums">{withoutTax ? 'None (LUT)' : formatPaise(totals.tax)}</dd>
          <dt className="font-semibold">{totalLabel}</dt>
          <dd className="text-right font-semibold tabular-nums">{formatPaise(totals.total)}</dd>
        </dl>
      </div>
      {withoutTax ? <p className="text-xs text-muted-foreground">Under the letter of undertaking no GST is charged; each line keeps its rate for GSTR-1.</p> : null}
      <p className="text-xs text-muted-foreground">
        GST % left on Auto uses the product&apos;s HSN rate and cess (GST setup), else its own rate. The final GST, cess and total are worked out when the {documentNoun} is saved (IGST
        instead of CGST + SGST for a customer in another state).
      </p>
    </div>
  );
}

export default InvoiceLinesEditor;
