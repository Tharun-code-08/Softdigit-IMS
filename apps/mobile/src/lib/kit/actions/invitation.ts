import { needs, type RecordAction } from '@/lib/kit/actions';
import type { Standing } from '@/lib/kit/step-rules';

export type InvitationFacts = {
  id: string;
  email: string;
  role: string;
  /** Whoever looks at it may give this role. */
  mayGive: boolean;
  /** They have come meanwhile: somebody with this address is in the company. */
  hasJoined?: boolean;
};
export type InvitationAction = 'send-again' | 'cancel';

/** Null: it is no longer open, and nobody has come with it. */
const isCancelled = (invitation: InvitationFacts | null): Standing => (invitation === null ? 'done' : invitation.hasJoined ? 'other' : 'open');

/** An invitation that is still open. */
export const INVITATION_ACTIONS: readonly RecordAction<InvitationFacts, InvitationAction>[] = [
  { id: 'send-again', label: 'Send again', icon: 'mail-outline', when: ({ mayGive }) => mayGive, may: needs('user:manage') },
  {
    id: 'cancel',
    label: 'Cancel invitation',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ role }, { me }) => role !== 'OWNER' || me.role === 'OWNER',
    may: needs('user:manage'),
    onEndedPlan: 'stays',
    step: {
      ask: ({ email }) => ({ title: `Cancel the invitation of ${email}?`, message: 'The link in the email stops working. You can invite them again at any time.', confirmLabel: 'Cancel invitation', cancelLabel: 'Go back', tone: 'danger' }),
      done: () => 'Invitation cancelled',
      stands: isCancelled,
      other: 'They have joined meanwhile. Look for them in the list.',
      isLast: true,
    },
  },
];
