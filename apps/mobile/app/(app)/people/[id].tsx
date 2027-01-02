import { useMemo, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ContactRow } from '@/components/ContactRow';
import { DetailField } from '@/components/DetailField';
import { Buttons, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { ChangePersonSheet } from '@/components/people/ChangePersonSheet';
import { OtherShopsSheet } from '@/components/people/OtherShopsSheet';
import { OtherSignIn } from '@/components/people/OtherSignIn';
import { PeopleGate } from '@/components/people/PeopleGate';
import { Button } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { readPerson, switchOff, switchOn, useLookingAtPeople, useOtherShops, usePerson, useRefreshPeople } from '@/hooks/use-people';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useStep } from '@/hooks/use-step';
import { withoutAction, type OfferedAction } from '@/lib/kit/actions';
import { PERSON_ACTIONS, type PersonAction } from '@/lib/kit/actions/person';
import { rereadRecord } from '@/lib/kit/reread';
import { ALL_SHOPS, hasAnotherShop, needsOtherSignIn, personFacts, personHint, personStatus, roleThere, roleTitle, signInRefusal, type PersonView } from '@/lib/people';
import { peopleKeys } from '@/lib/query-keys';
import { isBoundToShops } from '@/lib/working-shop';

/** Settings › People › one of them: their role and shops, and whether they can sign in. */
export default function PersonScreen() {
  return <PeopleGate><PersonPage /></PeopleGate>;
}

function PersonPage() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const isReadOnly = useReadOnlyPlan();
  const refreshPeople = useRefreshPeople();
  const looking = useLookingAtPeople();
  const [opened, setOpened] = useState<'change' | 'other-shops' | null>(null);
  const close = () => setOpened(null);

  const { data, error, isError, isRefetchError, dataUpdatedAt, refetch } = usePerson(id);
  const person = useMemo(() => (data ? personFacts(data, looking) : undefined), [data, looking]);
  const hasOthers = person !== undefined && isBoundToShops(person.role) && hasAnotherShop(person, looking.shops);
  const others = useOtherShops(id, hasOthers);

  const step = useStep<PersonView>({
    record: person,
    reread: async () => {
      const now = await rereadRecord(queryClient, peopleKeys.person(id), () => readPerson(id));
      return now && personFacts(now, looking);
    },
    onChanged: refreshPeople,
  });
  const offered = useActions(PERSON_ACTIONS, person);
  // The server replaces the whole list of shops, so it has to be known first.
  const can = others.data ? offered : withoutAction(offered, 'other-shops');

  function onAction({ id: action, step: rules }: OfferedAction<PersonView, PersonAction>, now: PersonView) {
    if (action === 'change' || action === 'other-shops') return setOpened(action);
    const send: (id: string, headers: Record<string, string>) => Promise<unknown> = action === 'switch-on' ? switchOn : switchOff;
    if (rules) void step.take(now, { id: action, rules, send: (headers) => send(now.id, headers) });
  }

  return (
    <>
      <RecordPage
        query={{ data: person, error, isError, isRefetchError, dataUpdatedAt, refetch }}
        about="this person"
        head={({ id: personId, name, role, isActive }) => ({ title: personId === looking.me.id ? `${name} (you)` : name, statuses: [personStatus(isActive)], who: roleTitle(role) })}
        actions={can}
        onAction={onAction}
        step={step}
        instead={person && !isReadOnly ? personHint(person, looking) : null}
        onPull={async () => {
          refreshPeople();
          void queryClient.invalidateQueries({ queryKey: peopleKeys.roles() });
          if (hasOthers) await others.refetch();
        }}
      >
        {(now) => (
          <>
            {!isReadOnly && (needsOtherSignIn(now, looking) || signInRefusal(step.refusal)) ? <OtherSignIn /> : null}
            <Section title="Contact">{now.email ? <ContactRow kind="email" value={now.email} /> : <Words tone="muted">No email address</Words>}</Section>
            <Section title="Shops">
              <DetailField label="Home shop" value={now.shopName || '—'} />
              {isBoundToShops(now.role) ? null : <Words tone="muted">{ALL_SHOPS}</Words>}
              {hasOthers ? <OtherShops query={others} /> : null}
            </Section>
          </>
        )}
      </RecordPage>
      {person && opened === 'change' ? <ChangePersonSheet person={person} onClose={close} /> : null}
      {person && others.data && opened === 'other-shops' ? <OtherShopsSheet person={person} now={others.data} onClose={close} /> : null}
    </>
  );
}

/** The shops they work in beside the home shop, each with their role there. */
function OtherShops({ query: { data, isError, refetch } }: { query: ReturnType<typeof useOtherShops> }) {
  if (!data) {
    if (!isError) return <Words tone="muted">Loading the other shops…</Words>;
    return (
      <>
        <Words tone="muted">Could not load the other shops.</Words>
        <Buttons><Button label="Try again" variant="secondary" size="sm" fullWidth={false} accessibilityLabel="Load the other shops again" onPress={() => void refetch()} /></Buttons>
      </>
    );
  }
  if (data.length === 0) return <DetailField label="Other shops" value="None" />;
  return (
    <>
      <Words tone="strong">Other shops</Words>
      {data.map(({ shopId, shopName, role }) => <DetailField key={shopId} label={shopName} value={roleThere(role)} />)}
    </>
  );
}
