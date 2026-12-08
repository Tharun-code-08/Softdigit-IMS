import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useModuleUsable } from '@/hooks/use-module-config';

const LINKS: { to: string; label: string; hint: string; module?: string }[] = [
  { to: '/accounting/setup', label: 'Books setup', hint: 'Set-up, readiness, ledger health, approval limits' },
  { to: '/accounting/payment-terms', label: 'Payment terms', hint: 'When invoices and bills fall due' },
  { to: '/accounting/modes-of-payment', label: 'Modes of payment', hint: 'The account each payment method uses' },
  // A Compliance page: listed here while GST & TDS is in use too.
  { to: '/compliance/gst', label: 'GST setup', hint: 'GSTINs, rates, HSN codes and tax rules', module: 'compliance' },
];

/** Settings -> Organisation (apps plan S6): where the accounting settings live, when accounting is on. */
export function AccountingSettingsCard() {
  const usable = useModuleUsable();
  if (!usable('accounting')) return null;
  return (
    <Card className="mb-4" data-testid="accounting-settings-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Accounting settings</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2">
        {LINKS.filter((l) => !l.module || usable(l.module)).map((l) => (
          <Link key={l.to} to={l.to} className="rounded-md border border-border p-3 text-sm hover:bg-accent">
            <span className="block font-medium">{l.label}</span>
            <span className="block text-xs text-muted-foreground">{l.hint}</span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
