import { useEffect, useMemo, useRef, useState } from 'react';
import { FreeOffers, SuggestedPrice } from '@/components/pricing/SuggestedPrice';
import { NO_SUGGESTIONS, SuggestedPricesFeed, type PricingContext, type SuggestedPrices } from '@/hooks/use-suggested-prices';
import { applySuggestions, freeOffers, isOffSuggestion, lineRate, suggestionRequest } from '@/lib/line-suggestions';
import { LineUnitSelect } from '@/components/goods-receipts/LineUnitSelect';
import { VariantGridDialog } from '@/components/products/VariantGridDialog';
import { placeVariantLines, type VariantPick } from '@/lib/variant-lines';
import { Plus, Trash2 } from '@/components/ui/icons';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { BarcodeInput, BarcodeNotFoundDialog } from '@/components/shared';
import { lookupBarcode, type BarcodeProduct } from '@/hooks/use-barcodes';
import { getApiErrorMessage } from '@/lib/api-error';
import { playScanError, playScanSuccess } from '@/lib/scan-feedback';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Product } from '@/hooks/use-products';
import type { GstSupplyType } from '@/lib/gst-supply-type';
import { isInterStateSupply } from '@/lib/gst-supply-type';
import {
  GST_FULL_PRESETS,
  GST_HALF_PRESETS,
  computeSalesLineGst,
  productGstRateToLinePercents,
} from '@/lib/sales-order-gst';

export type SalesLineDraft = {
  productId: string;
  quantity: string;
  unitPrice: string;
  uom: string;
  cgstPercent: string;
  sgstPercent: string;
  igstPercent: string;
  /** Cess % of the taxable value, from the product's HSN rate. */
  cessRate: string;
  /** Cess per unit, from the product's HSN rate. */
  cessPerUnit: string;
  /** B2.1c-2: the rate was changed by hand (or kept from a saved document), so a suggested price no longer fills it. */
  priceManual?: boolean;
  /** B2.1c-2: a free line a pricing rule gives (rate 0). */
  isFree?: boolean;
  /** B3.1c: stock units in the line's unit (12 for a box of 12); 1 or empty in the stock unit. */
  uomFactor?: number;
};

export function emptySalesLine(): SalesLineDraft {
  return {
    productId: '',
    quantity: '1',
    unitPrice: '0',
    uom: 'pcs',
    // A line without a product carries no GST; picking a product takes its rate.
    cgstPercent: '0',
    sgstPercent: '0',
    igstPercent: '18',
    cessRate: '0',
    cessPerUnit: '0',
  };
}

type Props = {
  items: SalesLineDraft[];
  products: Product[];
  supplyType: GstSupplyType;
  onChange: (items: SalesLineDraft[]) => void;
  formatAmount: (value: number) => string;
  compact?: boolean;
  /** Shop context recorded with each scan for audit; scanning is enabled regardless. */
  scanShopId?: string;
  /** B2.1c-2: the order's customer, shop and date, so lines take the suggested price. */
  pricing?: PricingContext;
  /** MRP pricing: the prices include GST; the tax shown is worked back out of them. */
  pricesIncludeTax?: boolean;
};

function updateLine(items: SalesLineDraft[], index: number, patch: Partial<SalesLineDraft>) {
  return items.map((row, i) => (i === index ? { ...row, ...patch } : row));
}

function GstPercentSelect({
  value,
  onChange,
  presets,
  compact,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  presets: readonly number[];
  compact?: boolean;
  label: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={compact ? 'h-8 w-18 text-xs' : 'h-8 w-20 text-xs'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {presets.map((preset) => (
          <SelectItem key={preset} value={String(preset)}>
            {preset}%
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * A line's GST from the product: its effective rate (the HSN code's rate and cess
 * from GST setup, else its own rate, which follows its category), split into CGST + SGST
 * or IGST, the way the server prices invoices and POS sales.
 */
export function applyProductGstToLine(
  product: Pick<Product, 'gstRate' | 'effectiveGstRate' | 'effectiveCessRate' | 'effectiveCessPerUnit'> | undefined,
  supplyType: GstSupplyType,
): Partial<SalesLineDraft> {
  const cess = { cessRate: String(product?.effectiveCessRate ?? 0), cessPerUnit: String(product?.effectiveCessPerUnit ?? 0) };
  const gstRate = Number(product?.effectiveGstRate ?? product?.gstRate ?? 0);
  if (gstRate <= 0) return { cgstPercent: '0', sgstPercent: '0', igstPercent: '0', ...cess };
  const percents = productGstRateToLinePercents(gstRate, supplyType);
  return {
    cgstPercent: String(percents.cgstPercent),
    sgstPercent: String(percents.sgstPercent),
    igstPercent: String(percents.igstPercent),
    ...cess,
  };
}

/**
 * B3.2b: the lines after picking a template's variants on line `index`. A variant already on the order (in its
 * stock unit) gets the quantity added; the others become lines in that line's place, each at the variant's price
 * with its (else the template's) unit and GST.
 */
export function withVariantLines(
  items: SalesLineDraft[],
  index: number,
  template: Product,
  picks: VariantPick[],
  products: Product[],
  supplyType: GstSupplyType,
): SalesLineDraft[] {
  return placeVariantLines(items, index, picks, {
    existing: (line, variantId) => line.productId === variantId && !line.isFree && (line.uomFactor ?? 1) === 1,
    add: (line, quantity) => ({ ...line, quantity: String((Number(line.quantity) || 0) + quantity) }),
    make: (variant, quantity) => {
      const catalog = products.find((p) => p.id === variant.id) ?? template;
      return {
        ...emptySalesLine(),
        productId: variant.id,
        quantity: String(quantity),
        unitPrice: String(Number(variant.sellingPrice)),
        uom: catalog.uom,
        uomFactor: 1,
        ...applyProductGstToLine(catalog, supplyType),
      };
    },
    empty: emptySalesLine,
  });
}

export function SalesOrderLineItemsEditor({
  items,
  products,
  supplyType,
  onChange,
  formatAmount,
  compact,
  scanShopId,
  pricing,
  pricesIncludeTax = false,
}: Props) {
  const selectContentClass = compact ? 'max-w-[min(24rem,90vw)]' : undefined;
  const interState = isInterStateSupply(supplyType);

  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [unknownBarcodePolicy, setUnknownBarcodePolicy] = useState<'AUTO_CREATE' | 'ASK' | 'REJECT' | null>(null);
  // Latest items + a promise chain so rapid scans apply sequentially instead
  // of clobbering each other through stale prop closures.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const scanQueue = useRef<Promise<void>>(Promise.resolve());

  const request = useMemo(() => suggestionRequest(items), [items]);
  const [priced, setPriced] = useState<SuggestedPrices>(NO_SUGGESTIONS);
  const { active, suggestions, canOverride } = pricing ? priced : NO_SUGGESTIONS;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // Fill suggested prices when they arrive (lines changed by hand keep theirs).
  useEffect(() => {
    const next = suggestions.size ? applySuggestions(itemsRef.current, suggestions) : null;
    if (next) {
      itemsRef.current = next;
      onChangeRef.current(next);
    }
  }, [suggestions]);
  const offers = active ? freeOffers(items, suggestions) : [];

  const addScannedProduct = (productId: string, payload?: BarcodeProduct, unit?: { code: string; factor: number } | null) => {
    const current = itemsRef.current;
    // B3.1d: a box's barcode adds a box (to a line in boxes), a piece's adds a piece.
    const sameUnit = (line: SalesLineDraft) => (unit ? line.uom.trim().toUpperCase() === unit.code : (line.uomFactor ?? 1) === 1);
    const existingIndex = current.findIndex((line) => line.productId === productId && !line.isFree && sameUnit(line));
    if (existingIndex >= 0) {
      const next = updateLine(current, existingIndex, {
        quantity: String((Number(current[existingIndex].quantity) || 0) + 1),
      });
      itemsRef.current = next;
      onChange(next);
      return;
    }
    const catalog = products.find((p) => p.id === productId);
    const newLine: SalesLineDraft = {
      ...emptySalesLine(),
      productId,
      unitPrice: String(Math.round(Number(catalog?.sellingPrice ?? payload?.sellingPrice ?? 0) * (unit?.factor ?? 1) * 100) / 100),
      uom: unit?.code ?? catalog?.uom ?? payload?.uom ?? 'pcs',
      uomFactor: unit?.factor ?? 1,
      ...applyProductGstToLine(
        catalog ?? (payload ? { gstRate: Number(payload.gstRate) } : undefined),
        supplyType,
      ),
    };
    const blankIndex = current.findIndex((line) => !line.productId);
    const next =
      blankIndex >= 0
        ? current.map((line, i) => (i === blankIndex ? newLine : line))
        : [...current, newLine];
    itemsRef.current = next;
    onChange(next);
  };

  // B3.2b: variants picked from a template's grid. A variant already on the order (in its stock unit) gets the
  // quantity added; the others become lines in place of the line the template was picked on.
  const [grid, setGrid] = useState<{ index: number; template: Product } | null>(null);
  const addVariants = (index: number, template: Product, picks: VariantPick[]) => {
    const next = withVariantLines(itemsRef.current, index, template, picks, products, supplyType);
    itemsRef.current = next;
    onChange(next);
  };

  const handleScan = (code: string) => {
    scanQueue.current = scanQueue.current.then(async () => {
      try {
        const result = await lookupBarcode(code, 'SALES_ORDER', scanShopId);
        if (result.duplicate) return; // server flagged a double-fired scan
        if (result.found) {
          playScanSuccess();
          addScannedProduct(result.product.id, result.product, result.unit);
        } else {
          playScanError();
          setUnknownBarcode(result.barcode);
          setUnknownBarcodePolicy(result.policy || 'ASK');
        }
      } catch (err) {
        playScanError();
        toast.error(getApiErrorMessage(err, 'Scan failed'));
      }
    });
  };

  return (
    <section className="space-y-3 rounded-xl border border-border p-4">
      {pricing ? <SuggestedPricesFeed ctx={pricing} lines={request} onChange={setPriced} /> : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="text-sm font-semibold text-foreground">Line items</h3>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <BarcodeInput
            onScan={handleScan}
            allowRepeatScans
            autoFocus={false}
            className="w-full sm:w-64"
            placeholder="Scan barcode to add item…"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChange([...items, emptySalesLine()])}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Add item
          </Button>
        </div>
      </div>

      <BarcodeNotFoundDialog
        barcode={unknownBarcode}
        policy={unknownBarcodePolicy}
        shopId={scanShopId}
        onClose={() => {
          setUnknownBarcode(null);
          setUnknownBarcodePolicy(null);
        }}
        products={products}
        onAttached={(productId) => addScannedProduct(productId)}
      />
      <VariantGridDialog
        template={grid?.template ?? null}
        shopId={scanShopId}
        onClose={() => setGrid(null)}
        onAdd={(picks) => {
          if (grid) addVariants(grid.index, grid.template, picks);
        }}
      />
      <FreeOffers
        offers={offers}
        products={products}
        onAdd={(offer) => {
          const p = products.find((x) => x.id === offer.productId);
          onChange([
            ...items.filter((line) => line.productId),
            { ...emptySalesLine(), productId: offer.productId, quantity: String(offer.quantity), unitPrice: '0', uom: p?.uom ?? 'pcs', isFree: true, ...applyProductGstToLine(p, supplyType) },
          ]);
        }}
      />
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/80">
              <TableHead className="min-w-40 text-xs">Product</TableHead>
              <TableHead className="text-xs">Qty</TableHead>
              <TableHead className="text-xs">UOM</TableHead>
              <TableHead className="text-xs">Rate</TableHead>
              <TableHead className="text-xs text-right">Taxable</TableHead>
              {interState ? (
                <TableHead className="text-xs">IGST%</TableHead>
              ) : (
                <>
                  <TableHead className="text-xs">CGST%</TableHead>
                  <TableHead className="text-xs">SGST%</TableHead>
                </>
              )}
              <TableHead className="text-xs text-right">Tax</TableHead>
              <TableHead className="text-xs text-right">Total</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Remove</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((line, index) => {
              const computed = computeSalesLineGst({
                quantity: Number(line.quantity),
                unitPrice: Number(line.unitPrice),
                cgstPercent: Number(line.cgstPercent),
                sgstPercent: Number(line.sgstPercent),
                igstPercent: Number(line.igstPercent),
                cessRate: Number(line.cessRate ?? 0),
                // Cess per unit is per stock unit: a box of 12 pays it 12 times.
                cessPerUnit: Number(line.cessPerUnit ?? 0) * (line.uomFactor || 1),
                supplyType,
                pricesIncludeTax,
              });
              const product = products.find((p) => p.id === line.productId);
              const suggestion = suggestions.get(String(index));
              const shown = suggestion ? { ...suggestion, rate: lineRate(line, suggestion) } : undefined;

              return (
                <TableRow key={index}>
                  <TableCell>
                    <Select
                      value={line.productId || 'none'}
                      onValueChange={(v) => {
                        if (v === 'none') return;
                        const p = products.find((x) => x.id === v);
                        // B3.2b: a template opens its grid; the variants picked take this line's place.
                        if (p?.isTemplate) {
                          // After the product list has closed, so the two overlays don't overlap.
                          window.setTimeout(() => setGrid({ index, template: p }), 0);
                          return;
                        }
                        onChange(
                          updateLine(items, index, {
                            productId: v,
                            unitPrice: String(p?.sellingPrice ?? line.unitPrice),
                            priceManual: false,
                            isFree: false,
                            uom: p?.uom ?? line.uom,
                            uomFactor: 1,
                            ...applyProductGstToLine(p, supplyType),
                          }),
                        );
                      }}
                    >
                      <SelectTrigger aria-label={`Line ${index + 1} product`} className="h-8 text-xs">
                        <SelectValue placeholder="Product" />
                      </SelectTrigger>
                      <SelectContent className={selectContentClass}>
                        <SelectItem value="none" disabled>
                          Select product
                        </SelectItem>
                        {products.map((p) => (
                          <SelectItem key={p.id} value={p.id} className="text-xs">
                            {p.productCode} — {p.description}{p.isTemplate ? ' · pick variants' : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {product && !compact ? (
                      <p className="mt-1 text-xs text-muted-foreground">{product.description}</p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={`Line ${index + 1} quantity`}
                      type="number"
                      inputMode="decimal"
                      min="0.0001"
                      className="h-8 w-20 text-xs"
                      value={line.quantity}
                      onChange={(e) =>
                        onChange(updateLine(items, index, { quantity: e.target.value }))
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <LineUnitSelect
                      productId={line.productId}
                      uom={line.uom}
                      quantity={Number(line.quantity) || 0}
                      rate={Number(line.unitPrice) || 0}
                      label={`Line ${index + 1} unit of measure`}
                      defaultFor="sales"
                      onChange={(uom, rate, factor) => onChange(updateLine(items, index, { uom, unitPrice: String(rate), uomFactor: factor }))}
                    />
                  </TableCell>
                  <TableCell>
                    {line.isFree ? (
                      <p className="w-24 pt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">Free</p>
                    ) : (
                      <>
                        <Input
                          aria-label={`Line ${index + 1} rate`}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          className="h-8 w-24 text-xs"
                          value={line.unitPrice}
                          readOnly={active && Boolean(suggestions.get(String(index))) && !canOverride}
                          title={active && !canOverride ? 'Your role uses the suggested price' : undefined}
                          onChange={(e) =>
                            onChange(updateLine(items, index, { unitPrice: e.target.value, priceManual: true }))
                          }
                        />
                        <SuggestedPrice
                          suggestion={shown}
                          off={isOffSuggestion(line, suggestion)}
                          label={`Line ${index + 1}`}
                          onUse={() => onChange(updateLine(items, index, { unitPrice: shown!.rate.toFixed(2), priceManual: false }))}
                        />
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                    {formatAmount(computed.taxable)}
                  </TableCell>
                  {interState ? (
                    <TableCell>
                      <GstPercentSelect
                        compact={compact}
                        label={`Line ${index + 1} IGST %`}
                        presets={GST_FULL_PRESETS}
                        value={line.igstPercent}
                        onChange={(v) => onChange(updateLine(items, index, { igstPercent: v }))}
                      />
                    </TableCell>
                  ) : (
                    <>
                      <TableCell>
                        <GstPercentSelect
                          compact={compact}
                          label={`Line ${index + 1} CGST %`}
                          presets={GST_HALF_PRESETS}
                          value={line.cgstPercent}
                          onChange={(v) => onChange(updateLine(items, index, { cgstPercent: v }))}
                        />
                      </TableCell>
                      <TableCell>
                        <GstPercentSelect
                          compact={compact}
                          label={`Line ${index + 1} SGST %`}
                          presets={GST_HALF_PRESETS}
                          value={line.sgstPercent}
                          onChange={(v) => onChange(updateLine(items, index, { sgstPercent: v }))}
                        />
                      </TableCell>
                    </>
                  )}
                  <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                    {formatAmount(computed.taxAmount)}
                  </TableCell>
                  <TableCell className="text-right text-xs font-medium tabular-nums">
                    {formatAmount(computed.lineTotal)}
                  </TableCell>
                  <TableCell>
                    {items.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove line ${index + 1}`}
                        className="h-8 w-8 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                        onClick={() => onChange(items.filter((_, i) => i !== index))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
