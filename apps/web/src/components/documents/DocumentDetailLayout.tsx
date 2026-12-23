import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { cn } from '@/lib/cn';
import { DocumentLedgerTab } from './DocumentLedgerTab';
import { DocumentEmailsTab } from './DocumentEmailsTab';
import type { DocumentPdfKind } from '@/lib/document-pdf';
import { isWhatsAppDocumentKind } from '@/hooks/use-document-whatsapp';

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
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<DocumentTab, HTMLButtonElement | null>>>({});
  // Arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern).
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = tabs.indexOf(tab);
    const nextIndex =
      event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
      : event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
      : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    choose(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-4">
      <Link to={props.back.to} className="inline-flex min-h-6 items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline max-md:mb-0 max-md:flex max-md:w-fit"><span aria-hidden="true">←</span> {props.back.label}</Link>
      <PageHeader title={props.title} description={props.description}>
        {props.actions}
      </PageHeader>
      {props.badges ? <div className="-mt-2 flex flex-wrap items-center gap-2">{props.badges}</div> : null}
      {tabs.length > 1 ? (
        <div role="tablist" aria-label="Document" className="flex gap-1 overflow-x-auto border-b border-border">
          {tabs.map((t) => (
            <button
              key={t}
              ref={(el) => { tabRefs.current[t] = el; }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`${baseId}-panel`}
              tabIndex={tab === t ? 0 : -1}
              onClick={() => choose(t)}
              onKeyDown={onTabKeyDown}
              className={cn('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40', tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
            >
              {t === 'emails' && props.emails && isWhatsAppDocumentKind(props.emails.kind) ? 'Messages' : LABELS[t]}
            </button>
          ))}
        </div>
      ) : null}
      <div role={tabs.length > 1 ? 'tabpanel' : undefined} id={`${baseId}-panel`} aria-labelledby={tabs.length > 1 ? `${baseId}-tab-${tab}` : undefined}>
        {tab === 'details' ? props.details : null}
        {tab === 'ledger' && props.ledger ? <DocumentLedgerTab sourceType={props.ledger.sourceType} sourceId={props.ledger.sourceId} /> : null}
        {tab === 'payments' ? props.payments : null}
        {tab === 'emails' && props.emails ? <DocumentEmailsTab kind={props.emails.kind} id={props.emails.id} /> : null}
      </div>
    </div>
  );
}
