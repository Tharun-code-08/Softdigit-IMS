import { useEffect, useRef } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Buttons, Section, Words } from '@/components/kit/Parts';
import { OtherSignIn } from '@/components/people/OtherSignIn';
import { PeopleGate } from '@/components/people/PeopleGate';
import { PlaceFields } from '@/components/people/PlaceFields';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, EmptyState, Muted, Screen } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postInvitation, useInvitations, useLookingAtPeople, usePeople, useRefreshPeople } from '@/hooks/use-people';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { ID } from '@/lib/kit/address';
import { useIsOnline } from '@/lib/network';
import {
  alreadyHere, emptyInvite, fullText, givesRoles, invitationTo, invitedText, inviteBody, inviteOf, inviteProblems, inviteQuestion, inviteRefusal, isEmptyInvite, personWith, roleChoices, rolesToGive, signInRefusal, type InviteBody, type InviteForm,
} from '@/lib/people';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { useAuthStore } from '@/store/authStore';

type Sent = Awaited<ReturnType<typeof postInvitation>>;

/** Settings › People › Invite: an email with a link, and the person chooses their own password. `again`: the open invitation that is sent once more. */
export default function InviteScreen() {
  const { again } = useLocalSearchParams<{ again?: string }>();
  const mayInvite = useAuthStore((state) => givesRoles(state.user?.role ?? ''));
  const earlierId = typeof again === 'string' && ID.test(again) ? again : null;
  return <PeopleGate>{mayInvite ? <Invite key={earlierId} earlierId={earlierId} /> : <Screen><EmptyState icon="lock-closed-outline" message="Only the Owner or an Admin can invite people." /></Screen>}</PeopleGate>;
}

function Invite({ earlierId }: { earlierId: string | null }) {
  const scope = useShopScope();
  const { shops } = scope;
  const isOnline = useIsOnline();
  const isReadOnly = useReadOnlyPlan();
  const queryClient = useQueryClient();
  const refreshPeople = useRefreshPeople();
  const { me, roles, mayChangeLogins, seats } = useLookingAtPeople();
  const people = usePeople().data;
  const invitations = useInvitations().data;
  const given = rolesToGive(roles, me.role);

  /** Something was sent in this visit. One of an earlier visit can be found as the form opens, and is not what the person came for. */
  const isSentNow = useRef(false);
  const form = useCreateForm<InviteForm, InviteBody, Sent>({
    // Sending one again is a form of its own, or the draft of a new one would stand in its place. It keeps no draft, as it is filled in from the list.
    form: earlierId ? 'user-invite-again' : 'user-invite',
    keepsDraft: earlierId === null,
    start: () => emptyInvite(scope.shopId),
    isEmpty: isEmptyInvite,
    send: async (body, key) => {
      isSentNow.current = true;
      try {
        return await postInvitation(body, key);
      } catch (error) {
        // The refusal can be news about the people here, such as that this one has joined.
        refreshPeople();
        throw error;
      }
    },
    what: 'invitation',
    saved: (sent) => invitedText(sent, !isSentNow.current),
    onSaved: (_id, _sent, isHere) => {
      refreshPeople();
      if (!isHere || !isSentNow.current) return;
      if (router.canGoBack()) router.back();
      else router.replace('/people' as Href);
    },
    names: { roleId: 'role' },
  });
  const { email, role, shopId } = form.values;
  const earlier = earlierId ? invitations?.find(({ id }) => id === earlierId) : undefined;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked, isGiven: earlier !== undefined }, (id) => form.fillOver({ shopId: id }));

  const { isFresh, fill } = form;
  useEffect(() => {
    if (isFresh && earlier && roles) fill(inviteOf(earlier, rolesToGive(roles, me.role), shops));
  }, [isFresh, earlier, roles, me.role, shops, fill]);

  // The places may have changed since the settings were read, such as on the website.
  const full = fullText(seats);
  const isFull = full !== null;
  useEffect(() => {
    if (isFull) void queryClient.invalidateQueries({ queryKey: ['mobile-config'] });
  }, [isFull, queryClient]);

  const known = personWith(people, email);
  const refusal = inviteRefusal(form.foot.save.refusal, known);
  const refused = signInRefusal(refusal);
  // A send without an answer is settled first, whatever stands in the way of the next one.
  const isOpen = form.save.unknown === null && !isReadOnly;
  /** Known before anything is typed, so it stands on top of the page. */
  const isBarred = isOpen && mayChangeLogins === false;

  async function save() {
    const wrong = inviteProblems(form.values, { given, people });
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    const question = inviteQuestion(form.values, { roles, earlier: invitationTo(invitations, email) });
    if (question && !(await confirmAction(question))) return;
    await form.submit(inviteBody(form.values));
  }

  return (
    <FormPage
      form={form}
      foot={
        isBarred ? null : isOpen && refused !== null ? <OtherSignIn refused={refused} /> : (
          <SaveFooter {...form.foot} save={{ ...form.foot.save, refusal }} label="Send invitation" reason={isReadOnly ? READ_ONLY_MESSAGE : (full ?? (isOnline ? null : 'You’re offline. This works only while connected.'))} onSave={() => void save()} />
        )
      }
    >
      {isBarred ? <OtherSignIn refused={refused} /> : null}
      {earlierId && invitations && !earlier && email === '' ? <Muted>That invitation is no longer open. Fill it in again to send a new one.</Muted> : null}
      <TextField label="Email *" {...form.field('email')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={254} hint="They get a link there to join, and choose their own password." />
      {known ? (
        <Section>
          <Words>{alreadyHere(known)}</Words>
          <Buttons><Button label={`Open ${known.name}`} variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(`/people/${known.id}` as Href)} /></Buttons>
        </Section>
      ) : null}
      <TextField label="Name" {...form.field('name')} autoCapitalize="words" maxLength={100} hint="They can change it." />
      <PlaceFields role={form.field('role')} choices={roleChoices(given)} roleNow={role} shop={shops.length > 1 || form.field('shopId').error ? form.field('shopId') : null} shops={shops} />
    </FormPage>
  );
}
