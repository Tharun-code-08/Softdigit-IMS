import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePricesIncludeTax, useSetPricesIncludeTax } from '@/hooks/use-tax-pricing';
import { getApiErrorMessage } from '@/lib/api-error';

/**
 * Settings: whether prices include GST (MRP pricing). On, a bill's total is the price × quantity and
 * CGST/SGST (or IGST) are worked back out of it and shown on the bill; off, GST is added on top.
 * New documents take the setting; documents already made keep theirs.
 */
export function TaxPricingCard() {
  const inclusive = usePricesIncludeTax();
  const save = useSetPricesIncludeTax();
  const change = (value: boolean) =>
    save.mutate(value, {
      onSuccess: () => toast.success(value ? 'Prices now include GST (MRP)' : 'GST is now added on top of prices'),
      onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save the GST pricing setting')),
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle>GST on prices</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-primary"
            checked={inclusive}
            disabled={save.isPending}
            onChange={(e) => change(e.target.checked)}
            aria-describedby="tax-pricing-hint"
          />
          <span>
            <span className="block text-sm font-medium text-foreground">Prices include GST (MRP)</span>
            <span id="tax-pricing-hint" className="block text-xs text-muted-foreground">
              The bill total stays at the price × quantity (the MRP). CGST and SGST, or IGST, are taken out of it and
              shown on the bill as a percentage and an amount. Applies to new sales orders, invoices, POS sales,
              purchase orders and supplier bills; documents already made keep theirs.
            </span>
          </span>
        </label>
      </CardContent>
    </Card>
  );
}
