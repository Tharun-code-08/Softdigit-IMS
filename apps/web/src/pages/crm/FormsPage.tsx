import { useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Leads, Plus } from '@/components/ui/icons';
import { useCrmAccess } from '@/features/crm/access';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { FormEditor } from '@/features/crm/forms/FormEditor';
import { useForms } from '@/features/crm/forms/hooks';
import { Marketplaces } from '@/features/crm/forms/Marketplaces';
import { MetaPages } from '@/features/crm/forms/MetaPages';
import { SiteChats } from '@/features/crm/forms/SiteChats';
import { Share } from '@/features/crm/forms/Share';
import { useSetup } from '@/features/crm/hooks';
import type { LeadForm } from '@/features/crm/types';

export function FormsPage() {
  const features = useSetup().data?.document.features;
  if (!features || features.forms || features.hooks || features.googleLeads) return <Forms />;
  // A company can have the chat box, or its accounts at marketplaces, without the forms.
  if (features.marketplaces || (features.siteChat && features.inbox)) return <WithoutForms chat={Boolean(features.siteChat && features.inbox)} marketplaces={Boolean(features.marketplaces)} />;
  return <AppLayout><PageHeader title="Lead forms" /><SwitchedOff what="Lead forms" /></AppLayout>;
}

function WithoutForms({ chat, marketplaces }: { chat: boolean; marketplaces: boolean }) {
  const { shops } = useCrmAccess();
  return <AppLayout><PageHeader title="Lead forms" description="Ways for strangers to reach you" />{marketplaces ? <Marketplaces /> : null}{chat ? <SiteChats shops={shops} /> : null}</AppLayout>;
}

const counted = (form: LeadForm) => [`${form.received} received`, form.waiting ? `${form.waiting} waiting` : '', form.tests ? `${form.tests} test` : ''].filter(Boolean).join(', ');

function Forms() {
  const forms = useForms();
  const { shops, company } = useCrmAccess();
  const features = useSetup().data?.document.features;
  /** null: closed. 'new' or the form being changed. */
  const [open, setOpen] = useState<LeadForm | 'new' | null>(null);
  const data = forms.data;
  return (
    <AppLayout>
      <PageHeader title="Lead forms" description="A form, a QR code or a link that turns an enquiry into a lead">
        {data ? <Button onClick={() => setOpen('new')}><Plus aria-hidden="true" /> New form</Button> : null}
      </PageHeader>
      {data && !data.protection ? <p role="status" className="mb-4 text-sm text-destructive">The spam check is not set up on this server, so a form cannot be opened yet.</p> : null}
      <QueryState query={forms} what="forms" rows={4} cols={2} isEmpty={(all) => all.forms.length === 0} empty={<EmptyState icon={Leads} title="No forms yet" description="Make one for your website, your shop window or an advertisement." />}>
        {(all) => (
          <ul className="space-y-3">
            {all.forms.map((form) => (
              <li key={form.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{form.name}</h2>
                  <Badge variant={form.active ? 'success' : 'outline'}>{form.active ? 'Open' : 'Closed'}</Badge>
                  <span className="text-muted-foreground">{[shops.find((one) => one.id === form.shopId)?.name, counted(form)].filter(Boolean).join(' · ')}</span>
                  <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Change ${form.name}`} onClick={() => setOpen(form)}>Change</Button>
                </div>
                {form.failed ? <p className="mt-1 text-destructive">{form.failed} could not be made into a lead. Ask SoftDigit to look.</p> : null}
                <details className="mt-2">
                  <summary className="cursor-pointer font-medium text-primary">Share and connect</summary>
                  <Share form={form} data={all} />
                </details>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {features?.metaLeads && company ? <MetaPages /> : null}
      {features?.marketplaces ? <Marketplaces /> : null}
      {features?.siteChat && features.inbox ? <SiteChats shops={shops} /> : null}
      {open && data ? <FormEditor data={data} shops={shops} form={open === 'new' ? null : open} onClose={() => setOpen(null)} /> : null}
    </AppLayout>
  );
}

export default FormsPage;
