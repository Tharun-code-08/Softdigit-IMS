import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner, StatusBadge } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { FileText, Send } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { toastQuotationSent } from '@/lib/quotation-sent-toast';
import { useCrmAccess } from '../access';
import { Panel } from '../components/bits';
import { useQuoteDeal, useSendDealQuotation } from '../hooks';
import type { DealDetail, DealQuotation, Setup } from '../types';
import { money } from './DealList';

/** The quotations of a deal. A new one takes the products and prices of the deal, so nothing is typed again. */
export function DealQuotations({ deal, setup }: { deal: DealDetail; setup: Setup | undefined }) {
  const access = useCrmAccess();
  const navigate = useNavigate();
  const quote = useQuoteDeal(deal.id);
  const send = useSendDealQuotation(deal.id);
  const [problem, setProblem] = useState('');
  const on = setup?.document.features.quotations === true;
  if (!on && deal.quotations.length === 0) return null;
  const mayQuote = access.quote && on;

  const make = () => {
    setProblem('');
    quote.mutate(undefined, {
      onSuccess: (made) => toast.success(`Quotation ${made.number} saved as a draft`),
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not make the quotation')),
    });
  };
  const sendOne = (one: DealQuotation) =>
    send.mutate(one.id, {
      onSuccess: (sent) => toastQuotationSent({ emailDelivery: sent.emailDelivery ?? undefined, whatsappDelivery: sent.whatsappDelivery ?? undefined }, navigate, `${one.number}: `),
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not send the quotation')),
    });

  return (
    <Panel title="Quotations" action={deal.quotations.length > 0 ? <Button asChild size="sm" variant="ghost"><Link to="/quotations">Open Price quotes</Link></Button> : undefined}>
      <div className="space-y-3">
        {deal.quotations.length === 0 ? <p className="text-sm text-muted-foreground">No quotation yet.</p> : (
          <ul className="divide-y divide-border text-sm">
            {deal.quotations.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                <span className="font-medium">{one.number}</span>
                {one.refused ? <span className="text-destructive">Customer said no</span> : <StatusBadge status={one.status} />}
                {one.expired ? <span className="text-destructive">Ran out</span> : null}
                {one.order ? <span className="text-muted-foreground">Order {one.order.number}</span> : null}
                <span className="ml-auto tabular-nums">{money(one.total)}</span>
                {mayQuote && one.status === 'DRAFT' ? (
                  <Button type="button" size="sm" variant="outline" aria-label={`Send ${one.number}`} loading={send.isPending && send.variables === one.id} disabled={send.isPending} onClick={() => sendOne(one)}>
                    <Send aria-hidden="true" /> Send
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <FormErrorBanner message={problem} />
        {mayQuote && deal.stageKind === 'OPEN' ? (
          <Button type="button" variant="outline" size="sm" loading={quote.isPending} onClick={make}><FileText aria-hidden="true" /> Make a quotation</Button>
        ) : null}
      </div>
    </Panel>
  );
}
