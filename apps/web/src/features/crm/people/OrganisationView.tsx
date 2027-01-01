import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Building2 } from '@/components/ui/icons';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { useCrmAccess } from '../access';
import { Facts, Panel } from '../components/bits';
import { moreFacts } from '../components/MoreFields';
import { isNotFound, useOrganisation, useSetup } from '../hooks';
import type { OrganisationDetail } from '../types';
import { TasksCard } from '../tasks/Tasks';
import { AddDialog, ChangeCompany } from './forms';
import { SalesParts, ServiceParts, inShort } from './Parts';

/** The page of one company: its people, its parts, and everything the shop has with any of them. */
export default function OrganisationView({ id }: { id: string }) {
  const company = useOrganisation(id);
  useDocumentTitleOverride(company.data?.name);
  if (company.isError && isNotFound(company.error)) return <EmptyState icon={Building2} title="Company not found" description="It is gone, or only a colleague works with it." action={<Button asChild variant="outline"><Link to="/crm/organisations">Back to the companies</Link></Button>} />;
  return <QueryState query={company} what="company" rows={8} cols={2} isEmpty={() => false}>{(data) => <View key={data.id} company={data} />}</QueryState>;
}

const linked = (to: string, name: string) => <Link to={to} className="font-medium text-primary hover:underline">{name}</Link>;

function View({ company }: { company: OrganisationDetail }) {
  const access = useCrmAccess();
  const setup = useSetup().data;
  const [doing, setDoing] = useState<'change' | 'add' | null>(null);
  const { name, city, gstin, parent, branches, people } = company;
  return (
    <>
      <PageHeader title={name} description={[gstin && `GSTIN ${gstin}`, city].filter(Boolean).join(', ') || 'Company'} breadcrumbs={[{ label: 'CRM', href: '/crm/my-day' }, { label: 'Organisations', href: '/crm/organisations' }, { label: name }]}>
        {access.write ? <Button variant="outline" onClick={() => setDoing('change')}>Edit</Button> : null}
        {/* A person is added to a shop; this company may still wait in the company list. */}
        {access.write && company.shop ? <Button variant="outline" onClick={() => setDoing('add')}>Add person</Button> : null}
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Panel title={people.length > 0 ? `People (${people.length})` : 'People'}>
            {people.length === 0 ? <p className="text-sm text-muted-foreground">Nobody yet.</p> : (
              <ul className="divide-y divide-border text-sm">
                {people.map((one) => <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">{linked(`/crm/people/${one.id}`, one.name)}{one.isCustomer ? <span className="text-xs text-muted-foreground">Customer</span> : null}<span className="ml-auto text-muted-foreground wrap-anywhere">{one.phone ?? one.email ?? ''}</span></li>)}
              </ul>
            )}
          </Panel>
          <SalesParts parts={company.parts} setup={setup} many />
          <TasksCard of={{ organisationId: company.id }} shopId={company.shop?.id ?? null} />
        </div>
        <div className="min-w-0 space-y-4">
          <Panel title="Company">
            <Facts rows={[
              { label: 'Part of', value: parent ? linked(`/crm/organisations/${parent.id}`, parent.name) : '' },
              { label: 'GSTIN', value: gstin ? (company.gstinWrong ? `${gstin} (check it: this is not a valid GSTIN)` : gstin) : '', missing: 'Not known' },
              { label: 'City', value: city },
              { label: 'Open now', value: inShort(company.parts) },
              { label: 'Shop', value: access.shops.length > 1 || access.company ? (company.shop?.name ?? 'No shop yet') : '' },
              ...moreFacts(setup?.document, 'company', company.answers),
            ]} />
          </Panel>
          {branches.length > 0 ? (
            <Panel title={`Its parts (${branches.length})`}><ul className="space-y-2 text-sm">{branches.map((one) => <li key={one.id}>{linked(`/crm/organisations/${one.id}`, one.name)}{one.city ? <span className="text-muted-foreground">, {one.city}</span> : null}</li>)}</ul></Panel>
          ) : null}
          <ServiceParts parts={company.parts} />
        </div>
      </div>
      {doing === 'change' ? <ChangeCompany company={company} onClose={() => setDoing(null)} /> : null}
      {doing === 'add' ? <AddDialog what="person" into={company} onClose={() => setDoing(null)} /> : null}
    </>
  );
}
