import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/hooks/use-confirm';
import { useCancelInvitation, useOpenInvitations, type OpenInvitation } from '@/hooks/use-users';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { roleDisplayLabel } from '@/lib/roles';

/** What somebody has to know to tell a wrong invitation from a right one. */
const facts = ({ name, role, shop, invitedBy, expiresAt }: OpenInvitation) =>
  [name, roleDisplayLabel(role.name), shop?.shopName, invitedBy && `invited by ${invitedBy.name}`, `open until ${formatRegionalDateTime(expiresAt)}`].filter(Boolean).join(' · ');

/**
 * Settings → Users: who was invited and has not come yet. The link in the mail lets somebody in until it ends, so an
 * invitation to a wrong address can be taken back here. Invitations to HR are under HR, Roles.
 */
export function UserInvitationsCard() {
  const { data: invitations } = useOpenInvitations();
  const cancel = useCancelInvitation();
  const { confirm, confirmDialog } = useConfirm();
  if (!invitations?.length) return null;

  const onCancel = async ({ id, email }: OpenInvitation) => {
    const sure = await confirm({
      title: `Cancel the invitation of ${email}?`,
      description: 'The link in the email stops working. You can invite them again at any time.',
      confirmLabel: 'Cancel invitation',
      cancelLabel: 'Go back',
      variant: 'destructive',
    });
    if (!sure) return;
    try {
      await cancel.mutateAsync(id);
      toast.success('Invitation cancelled.');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not cancel the invitation.'));
    }
  };

  return (
    <section aria-label="Open invitations" className="mt-6 space-y-3 rounded-lg border p-4">
      <div>
        <h3 className="text-sm font-semibold">Open invitations</h3>
        <p className="text-xs text-muted-foreground">They were invited and have not joined yet.</p>
      </div>
      <ul className="space-y-2">
        {invitations.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="min-w-0">
              <p className="break-words font-medium">{invitation.email}</p>
              <p className="break-words text-xs text-muted-foreground">{facts(invitation)}</p>
            </div>
            <Button type="button" size="sm" variant="outline" aria-label={`Cancel the invitation of ${invitation.email}`} onClick={() => void onCancel(invitation)} disabled={cancel.isPending}>
              Cancel
            </Button>
          </li>
        ))}
      </ul>
      {confirmDialog}
    </section>
  );
}
