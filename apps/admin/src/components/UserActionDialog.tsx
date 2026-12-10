import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { usersApi, type UserAction, type UserDetail } from '@/lib/users-api';

const TITLES: Record<UserAction, string> = {
  unlock: 'Unlock sign-in',
  mfa_reset: 'Reset two-step sign-in',
  sessions_end: 'End all sessions',
};

/**
 * One account action. Shows who and which workspaces it affects, asks for a reason, and sends once: the request id is
 * fixed for the life of the dialog, so a retry after a network error cannot apply it twice. MFA reset also needs the
 * person's email typed, because it removes a security factor.
 */
export function UserActionDialog({ detail, action, onClose }: { detail: UserDetail; action: UserAction; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user, memberships, sessions } = detail;
  const workspaces = memberships.filter((m) => m.status === 'ACTIVE');

  const mutation = useMutation({
    mutationFn: (reason: string) => {
      if (action === 'unlock') return usersApi.unlock(user.id, { reason, requestId });
      if (action === 'mfa_reset') return usersApi.resetMfa(user.id, { reason, requestId, confirmEmail: user.email });
      return usersApi.endSessions(user.id, { reason, requestId });
    },
    onSuccess: async (result) => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['user', user.id] }), queryClient.invalidateQueries({ queryKey: ['users'] })]);
      const ended = result.sessionsEnded ? ` ${result.sessionsEnded} session${result.sessionsEnded === 1 ? '' : 's'} ended.` : '';
      const done: Record<UserAction, string> = {
        unlock: `${user.name} can sign in again.`,
        mfa_reset: `Two-step sign-in was reset for ${user.name}.${ended}`,
        sessions_end: `${user.name} was signed out everywhere.${ended}`,
      };
      toast.show(done[action], 'success');
      onClose();
    },
  });

  return (
    <ConfirmDialog
      title={TITLES[action]}
      confirmLabel={TITLES[action]}
      tone={action === 'unlock' ? 'default' : 'danger'}
      requireText={action === 'mfa_reset' ? user.email : undefined}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket reference. Not sent to the person.' }}
      busy={mutation.isPending}
      error={mutation.error ? errorMessage(mutation.error) : null}
      onConfirm={(reason) => mutation.mutate(reason)}
      onCancel={onClose}
    >
      <div className="space-y-3">
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 rounded-md border border-slate-200 bg-slate-50 p-3">
          <dt className="text-slate-500">Person</dt>
          <dd className="font-medium text-slate-900">{user.name}</dd>
          <dt className="text-slate-500">Email</dt>
          <dd className="break-all">{user.email}</dd>
          <dt className="text-slate-500">Workspaces</dt>
          <dd>{workspaces.length ? workspaces.map((m) => `${m.companyName} (${m.companyCode}, ${m.role.toLowerCase()})`).join('; ') : 'None'}</dd>
        </dl>
        {action === 'unlock' && <p>Clears the lockout from failed passwords or codes. Nothing else changes.</p>}
        {action === 'mfa_reset' && (
          <p>
            Removes every way they confirm sign-ins (mobile code and authenticator app), {user.mfa.backupCodesLeft} unused backup code{user.mfa.backupCodesLeft === 1 ? '' : 's'} and trusted devices, and ends all{' '}
            {sessions.length} open session{sessions.length === 1 ? '' : 's'}. The next password sign-in asks them to set two-step sign-in up again. Only do this after
            confirming who is asking.
          </p>
        )}
        {action === 'sessions_end' && (
          <p>
            Signs {user.name} out on every device and in every workspace: {sessions.length} open session{sessions.length === 1 ? '' : 's'}. Access stops at once, not when
            the current sign-in expires.
          </p>
        )}
        <p className="text-xs text-slate-500">
          {user.name} gets an email saying SoftDigit support did this, without the reason. Each workspace above sees it in its audit log.
        </p>
      </div>
    </ConfirmDialog>
  );
}
