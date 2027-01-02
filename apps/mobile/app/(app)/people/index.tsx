import { useCallback, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { InvitationSheet } from '@/components/people/InvitationSheet';
import { PeopleGate } from '@/components/people/PeopleGate';
import { StaleNotice } from '@/components/StaleNotice';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useInvitations, useLookingAtPeople, usePeople } from '@/hooks/use-people';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useWholeList } from '@/hooks/use-whole-list';
import { givesRoles, INVITED, openUntil, peopleRows, personLine, personStatus, seatsText, STATE_CHIPS, STATES, type Invitation, type PeopleRow } from '@/lib/people';

const idOf = ({ id }: PeopleRow) => id;

/** Settings › People: who works in the company, and who was invited and has not come yet. */
export default function PeopleScreen() {
  return <PeopleGate><People /></PeopleGate>;
}

function People() {
  const people = usePeople();
  const invitations = useInvitations();
  const { me, seats } = useLookingAtPeople();
  const isReadOnly = useReadOnlyPlan();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', state: STATES });
  const [opened, setOpened] = useState<Invitation | null>(null);
  const { search, state } = asked;

  const rows = useMemo(() => peopleRows(people.data ?? [], invitations.data ?? [], { search, state }), [people.data, invitations.data, search, state]);
  const { data, error, isError, isRefetchError } = state === 'INVITED' ? invitations : people;
  const list = useWholeList({ data, error, isError, isRefetchError, refetch: () => Promise.all([people.refetch(), invitations.refetch()]) }, rows, idOf);
  const isMissingInvited = state !== 'INVITED' && invitations.isLoadingError;

  const myId = me.id;
  const draw = useCallback(({ person, invitation }: PeopleRow) => {
    if (invitation) {
      const { email, role, shopName, expiresAt } = invitation;
      return <OpenCard title={email} about={`${personLine({ role, shopName })} · ${openUntil(expiresAt)}`} statuses={[INVITED]} hint="Opens the invitation" onPress={() => setOpened(invitation)} />;
    }
    return (
      <OpenCard
        title={person.id === myId ? `${person.name} (you)` : person.name}
        about={personLine(person)}
        statuses={[personStatus(person.isActive)]}
        hint="Opens the person"
        onPress={() => router.push(`/people/${person.id}` as Href)}
      />
    );
  }, [myId]);

  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="the people"
        part={JSON.stringify(asked)}
        shown={seatsText(seats)}
        search={{ value: search, placeholder: 'Search by name or email', onSearch: (typed) => change({ search: typed }) }}
        empty={{ icon: 'people-outline', title: 'Nobody here yet', message: 'Invite whoever works with you.' }}
        add={!isReadOnly && givesRoles(me.role) ? { label: 'Invite', icon: 'person-add-outline', onPress: () => router.push('/people/invite' as Href) } : null}
        isFiltered={isFiltered}
        onShowAll={showAll}
        renderItem={draw}
      >
        <FilterChips options={STATE_CHIPS} value={state ?? ''} onChange={(next) => change({ state: next })} />
        {isMissingInvited ? <StaleNotice message="Could not load who was invited." onRetry={() => void invitations.refetch()} /> : null}
      </ListPage>
      {opened ? <InvitationSheet invitation={opened} onClose={() => setOpened(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
