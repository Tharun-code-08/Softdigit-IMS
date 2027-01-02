import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Facts, Sheet } from '@/components/kit/Sheet';
import { StepNotes } from '@/components/kit/StepNotes';
import { Button } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { cancelInvitation, readInvitations, readPeople, useLookingAtPeople, useRefreshPeople } from '@/hooks/use-people';
import { useStep } from '@/hooks/use-step';
import { instantText } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { INVITATION_ACTIONS, type InvitationAction, type InvitationFacts } from '@/lib/kit/actions/invitation';
import { openUntil, personWith, rolesToGive, roleTitle, type Invitation } from '@/lib/people';
import { peopleKeys } from '@/lib/query-keys';
import { spacing } from '@/theme';

/** Somebody who was invited and has not come yet: send it again, or take it back. */
export function InvitationSheet({ invitation, onClose }: { invitation: Invitation; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { me, roles } = useLookingAtPeople();
  const refreshPeople = useRefreshPeople();
  const { id, email, name, role, shopName, invitedBy, invitedAt, expiresAt } = invitation;
  const facts = useMemo((): InvitationFacts => ({ id, email, role, mayGive: rolesToGive(roles, me.role).includes(role) }), [id, email, role, roles, me.role]);

  const step = useStep<InvitationFacts>({
    record: facts,
    // Once it is no longer open, the list of the people says whether they have come with it.
    reread: async () => {
      const open = await readInvitations();
      queryClient.setQueryData(peopleKeys.invitations(), open);
      // Somebody may have sent a newer one to the same address meanwhile: then a link still works, and nothing is called cancelled.
      if (open.some((one) => one.id === id || one.email === email)) return facts;
      return personWith(await readPeople(), email) ? { ...facts, hasJoined: true } : null;
    },
    onChanged: refreshPeople,
  });
  const { main, rest } = useActions(INVITATION_ACTIONS, facts);
  const isBusy = step.busy !== null;

  function run({ id: action, step: rules }: OfferedAction<InvitationFacts, InvitationAction>) {
    if (action === 'send-again') {
      onClose();
      return router.push(`/people/invite?again=${id}` as Href);
    }
    if (rules) void step.take(facts, { id: action, rules, send: (headers) => cancelInvitation(id, headers), onDone: onClose });
  }

  return (
    <Sheet
      title={name || email}
      subtitle={name ? email : undefined}
      busy={isBusy}
      endIsNew={step.other !== null || step.unknown !== null}
      onClose={onClose}
      footer={
        <View style={styles.foot}>
          <StepNotes step={step} />
          {/* Once they have come there is nothing left to send or to cancel. */}
          {step.other ? null : [...(main ? [main] : []), ...rest].map((action) => (
            <Button key={action.id} label={action.label} icon={action.icon} variant={action.tone === 'danger' ? 'danger' : 'primary'} onPress={() => run(action)} loading={step.busy === action.id} disabled={isBusy} />
          ))}
          <Button label="Close" variant="ghost" onPress={onClose} disabled={isBusy} />
        </View>
      }
    >
      <Facts
        lines={[
          `Role: ${roleTitle(role)}`,
          ...(shopName ? [`Home shop: ${shopName}`] : []),
          `Invited ${instantText(invitedAt)}${invitedBy ? ` by ${invitedBy}` : ''}, ${openUntil(expiresAt)}`,
        ]}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({ foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%', gap: spacing.xs } });
