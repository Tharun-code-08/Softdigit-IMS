import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { cn } from '@/lib/cn';
import { DocumentLedgerTab } from './DocumentLedgerTab';
import { DocumentEmailsTab } from './DocumentEmailsTab';
import type { DocumentPdfKind } from '@/lib/document-pdf';

/**
 * A billing document's page (apps plan S11a): a header with its number, status and
 * actions, then tabs. Details always; Ledger only with Accounting on and
 * accounting:read; Payments and Emails when the document has them. The tab is in
 * the URL (?tab=) so links and refreshes keep it.
 */

export type DocumentTab = 'details' | 'ledger' | 'payments' | 'emails';
const LABELS: Record<DocumentTab, string> = { details: 'Details', ledger: 'Ledger', payments: 'Payments', emails: 'Emails' };

type Props = {
  title: string;
  description?: string;
  /** Status badge and the like, shown beside the title. */
  badges?: ReactNode;
  actions?: ReactNode;
  back: { to: string; label: string };
  details: ReactNode;
  payments?: ReactNode;
  /** The document's PDF/email kind, when it is emailed. */
  emails?: { kind: DocumentPdfKind; id: string };
  /** gl_vouchers.source_type and id, when it posts to the ledger. */
  ledger?: { sourceType: string; sourceId: string };
};

/** The tabs this user sees, in order. */
export function visibleTabs(p: Pick<Props, 'payments' | 'emails' | 'ledger'>, canSeeLedger: boolean): DocumentTab[] {
  return ['details', ...(p.ledger && canSeeLedger ? ['ledger' as const] : []), ...(p.payments ? ['payments' as const] : []), ...(p.emails ? ['emails' as const] : [])];
}

export function DocumentDetailLayout(props: Props) {
  const [params, setParams] = useSearchParams();
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  const canSeeLedger = usable('accounting') && hasPermission(user, 'accounting:read');
  const tabs = visibleTabs(props, canSeeLedger);
  const asked = params.get('tab') as DocumentTab | null;
  const tab: DocumentTab = asked && tabs.includes(asked) ? asked : 'details';
  const choose = (next: DocumentTab) => {
    const p = new URLSearchParams(params);
    if (next === 'details') p.delete('tab');
    else p.set('tab', next);
    setParams(p, { replace: true });
  };

  return (
    <div className="space-y-4">
      <Link to={props.back.to} className="text-sm text-muted-foreground hover:underline">← {props.back.label}</Link>
      <PageHeader title={props.title} description={props.description}>
        {props.actions}
      </PageHeader>
      {props.badges ? <div className="-mt-2 flex flex-wrap items-center gap-2">{props.badges}</div> : null}
      {tabs.length > 1 ? (
        <div role="tablist" aria-label="Document" className="flex gap-1 border-b">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => choose(t)}
              className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
            >
              {LABELS[t]}
            </button>
          ))}
        </div>
      ) : null}
      <div role="tabpanel" aria-label={LABELS[tab]}>
        {tab === 'details' ? props.details : null}
        {tab === 'ledger' && props.ledger ? <DocumentLedgerTab sourceType={props.ledger.sourceType} sourceId={props.ledger.sourceId} /> : null}
        {tab === 'payments' ? props.payments : null}
        {tab === 'emails' && props.emails ? <DocumentEmailsTab kind={props.emails.kind} id={props.emails.id} /> : null}
      </div>
    </div>
  );
}
