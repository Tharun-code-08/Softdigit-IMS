import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Phone, Plus, Users } from '@/components/ui/icons';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { useCrmAccess } from '../access';
import { Facts, Notice, Panel } from '../components/bits';
import { moreFacts } from '../components/MoreFields';
import { isNotFound, usePerson, useSetup } from '../hooks';
import { PermissionList } from '../lead/PersonCard';
import type { PersonDetail } from '../types';
import { telLink } from '../words';
import { MeetingsCard } from '../meetings/Meetings';
import { TasksCard } from '../tasks/Tasks';
import { birthdayWords } from '../when';
import { ChangePerson } from './forms';
import { SalesParts, ServiceParts, inShort } from './Parts';

const EmailDialog = lazy(() => import('../email/EmailDialog'));
const PointsCard = lazy(() => import('../loyalty/PointsCard'));
const VisitsCard = lazy(() => import('../visits/Visits').then((one) => ({ default: one.VisitsCard })));
const ErasePerson = lazy(() => import('./ErasePerson'));

/** The page of one person: who they are, and everything the shop has with them. */
export default function PersonView({ id }: { id: string }) {
  const person = usePerson(id);
  useDocumentTitleOverride(person.data?.name);
  if (person.isError && isNotFound(person.error)) return <EmptyState icon={Users} title="Person not found" description="They are gone, or a colleague works with them." action={<Button asChild variant="outline"><Link to="/crm/people">Back to the people</Link></Button>} />;
  return <QueryState query={person} what="person" rows={8} cols={2} isEmpty={() => false}>{(data) => <View key={data.id} person={data} />}</QueryState>;
}

function View({ person }: { person: PersonDetail }) {
  const access = useCrmAccess();
  const setup = useSetup().data;
  const navigate = useNavigate();
  const [changing, setChanging] = useState(false);
  const [mailing, setMailing] = useState(false);
  const [erasing, setErasing] = useState(false);
  const { name, phone, email, city, organisation } = person;
  const on = setup?.document.features;
  const addLead = () => navigate('/crm/leads/new', { state: { person: { id: person.id, shop: person.shop, name, phone: phone ?? '', email: email ?? '', organisation: organisation?.name ?? '', city: city ?? '' } } });
  return (
    <>
      <PageHeader title={name} description={[organisation?.name, city].filter(Boolean).join(', ') || 'Person'} breadcrumbs={[{ label: 'CRM', href: '/crm/my-day' }, { label: 'People', href: '/crm/people' }, { label: name }]}>
        {phone ? <Button asChild variant="outline"><a href={telLink(phone)}><Phone aria-hidden="true" /> Call</a></Button> : null}
        {setup?.document.features.email && access.write && email ? <Button variant="outline" onClick={() => setMailing(true)}>Email</Button> : null}
        {access.write ? <Button variant="outline" onClick={() => setChanging(true)}>Edit</Button> : null}
        {access.write ? <Button onClick={addLead}><Plus aria-hidden="true" /> Add lead</Button> : null}
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4"><SalesParts parts={person.parts} setup={setup} many={false} />{on?.meetings ? <MeetingsCard of={{ contactId: person.id }} shopId={person.shop?.id ?? null} /> : null}<TasksCard of={{ contactId: person.id }} shopId={person.shop?.id ?? null} />{on?.visits ? <Suspense fallback={null}><VisitsCard contactId={person.id} name={name} shopId={person.shop?.id ?? null} /></Suspense> : null}</div>
        <div className="min-w-0 space-y-4">
          <Panel title="Person">
            <Facts rows={[
              { label: 'Phone', value: phone, missing: 'Not known' },
              { label: 'Email', value: email, missing: 'Not known' },
              { label: 'Company', value: organisation ? (organisation.mayOpen ? <Link to={`/crm/organisations/${organisation.id}`} className="text-primary hover:underline">{organisation.name}</Link> : organisation.name) : '' },
              { label: 'City', value: city },
              { label: 'Birthday', value: person.birthday ? birthdayWords(person.birthday) : '' },
              { label: 'Customer', value: person.customer ? `${person.customer.name} (${person.customer.code})` : person.isCustomer ? 'Yes' : 'Not yet' },
              { label: 'Open now', value: inShort(person.parts) },
              { label: 'Added by', value: person.owner?.name ?? '' },
              { label: 'Shop', value: access.shops.length > 1 || access.company ? (person.shop?.name ?? 'No shop yet') : '' },
              ...moreFacts(setup?.document, 'person', person.answers),
            ]} />
            <section aria-label="May we contact?" className="mt-5 border-t border-border pt-4"><h3 className="mb-2 text-sm font-semibold">May we contact?</h3><PermissionList permissions={person.permissions} /></section>
          </Panel>
          {person.knownElsewhere ? <Notice title="Already known in the company">Another shop has a contact with this number. Details stay with that shop.</Notice> : null}
          {on?.loyalty && person.customerId ? <Suspense fallback={null}><PointsCard customerId={person.customerId} /></Suspense> : null}
          <ServiceParts parts={person.parts} />
          {access.owner ? <Button type="button" size="sm" variant="ghost" onClick={() => setErasing(true)}>Delete this person's data</Button> : null}
        </div>
      </div>
      {changing ? <ChangePerson person={person} onClose={() => setChanging(false)} /> : null}
      {erasing ? <Suspense fallback={null}><ErasePerson id={person.id} name={name} onClose={() => setErasing(false)} /></Suspense> : null}
      {mailing && email ? <Suspense fallback={null}><EmailDialog about={{ contactId: person.id }} to={email} name={name} permissions={person.permissions} onClose={() => setMailing(false)} /></Suspense> : null}
    </>
  );
}
