import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2 } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import type { GstRule } from '@/lib/gst-category';
import { useApplyGstCategoryRules, useGstCategoryPreview, useGstCategoryRules } from '@/hooks/use-gst-category-rules';

/** How many preview rows to list. */
const PREVIEW_ROWS = 10;

function RuleRows({ rules, kind }: { rules: GstRule[]; kind: string }) {
  return (
    <>
      {rules.map((rule) => (
        <TableRow key={rule.id}>
          <TableCell className="py-1.5">
            <span className="font-medium text-foreground">{rule.label}</span>
            <span className="ml-1 text-xs text-muted-foreground">({kind})</span>
            {rule.note ? <p className="text-xs text-muted-foreground">{rule.note}</p> : null}
          </TableCell>
          <TableCell className="py-1.5 text-right tabular-nums">{rule.rate}%</TableCell>
        </TableRow>
      ))}
    </>
  );
}

/**
 * "GST by category": shows the rule table, previews (dry run) which products'
 * GST % would change, and overwrites them all on "Apply to all products".
 */
export function GstCategoryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const rules = useGstCategoryRules(open);
  const preview = useGstCategoryPreview(open);
  const apply = useApplyGstCategoryRules();
  const result = preview.data;

  const onApply = async () => {
    try {
      const applied = await apply.mutateAsync();
      toast.success(
        applied.changed === 0
          ? 'Every product already has its category GST rate'
          : `GST rate updated on ${applied.changed} product${applied.changed === 1 ? '' : 's'}`,
      );
      onOpenChange(false);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not update GST rates'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>GST by category</DialogTitle>
          <DialogDescription>
            Set every product&apos;s GST % from its category and item name, using the slabs in force since 22 Sep 2025
            (0%, 5%, 18%, 40%).
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Rates used</h3>
          {rules.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading rules…</p>
          ) : rules.data ? (
            <>
              <div className="max-h-56 overflow-y-auto rounded-md border border-border">
                <Table data-testid="gst-rules-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Category or item</TableHead>
                      <TableHead className="text-right">GST</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <RuleRows rules={rules.data.categoryRules} kind="category" />
                    <RuleRows rules={rules.data.itemRules} kind="item" />
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                Item names are checked first, then the category; anything else gets {rules.data.defaultRule.rate}%.{' '}
                {rules.data.disclaimer}
              </p>
            </>
          ) : (
            <p className="text-sm text-destructive">Could not load the GST rules.</p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Preview</h3>
          {preview.isLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Checking products…
            </p>
          ) : preview.isError ? (
            <p className="text-sm text-destructive">{getApiErrorMessage(preview.error, 'Could not preview the changes')}</p>
          ) : result ? (
            <>
              <p className="text-sm text-foreground" role="status">
                {result.changed === 0
                  ? `All ${result.total} products already have their category rate.`
                  : `${result.changed} of ${result.total} products will change.`}
              </p>
              {result.changed > 0 ? (
                <div className="rounded-md border border-border">
                  <Table data-testid="gst-preview-table">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Code</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead className="text-right">GST</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.changes.slice(0, PREVIEW_ROWS).map((change) => (
                        <TableRow key={change.id}>
                          <TableCell className="py-1.5 font-mono text-xs">{change.productCode}</TableCell>
                          <TableCell className="py-1.5">
                            {change.description}
                            <span className="block text-xs text-muted-foreground">{change.label}</span>
                          </TableCell>
                          <TableCell className="py-1.5 text-right tabular-nums whitespace-nowrap">
                            {change.from}% → {change.to}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {result.changed > PREVIEW_ROWS ? (
                    <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                      and {result.changed - PREVIEW_ROWS} more
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </section>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={onApply} disabled={apply.isPending || !result || result.changed === 0}>
            {apply.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Apply to all products
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
