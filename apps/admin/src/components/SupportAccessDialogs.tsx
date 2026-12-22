import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { supportAccessApi, SUPPORT_DURATIONS, type SupportDuration, type SupportSession } from '@/lib/users-api';
import { Select } from '@/components/ui/Select';

const durationLabel = (m: number) => (m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`);

/**
 * Asks a tenant for read-only support access. The tenant's administrator approves it in the web app; nothing is opened
 * until then. The scope is fixed (read products) and the window short. One request per dialog.
 */
export function RequestSupportDialog({ tenant, onClose }: { tenant: { id: string; companyName: string; companyCode: string }; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [purpose, setPurpose] = useState('');
  const [duration, setDuration] = useState<SupportDuration>(60);
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const ids = useId();
  const mutation = useMutation({
    mutationFn: (justification: string) => supportAccessApi.request({ companyId: tenant.id, purpose: purpose.trim(), justification, durationMinutes: duration, requestId }),
    onSuccess: async (session) => {
      await queryClient.invalidateQueries({ queryKey: ['support-sessions'] });
      toast.show(`Access requested. ${tenant.companyName}'s administrator must approve it.`, 'success');
      onClose();
      navigate(`/support-access/${session.id}`);
    },
  });
  return (
    <ConfirmDialog
      title="Request support access"
      confirmLabel="Send request"
      reason={{ required: true, maxLength: 2000, label: 'Justification for the tenant administrator', placeholder: 'What the customer asked for, and the ticket' }}
      busy={mutation.isPending}
      disabled={purpose.trim().length < 3}
      error={mutation.error ? errorMessage(mutation.error) : null}
      onConfirm={(reason) => mutation.mutate(reason)}
      onCancel={onClose}
    >
      <div className="space-y-3">
        <p>
          Asks <strong>{tenant.companyName}</strong> ({tenant.companyCode}) for access. Their administrator approves or rejects it in the web app, and can end it at any
          time. Every read is recorded.
        </p>
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 rounded-md border border-slate-200 bg-slate-50 p-3">
          <dt className="text-slate-500">Scope</dt>
          <dd>Read products only. No changes are possible.</dd>
        </dl>
        <label className="block text-sm">
          <span className="font-medium text-slate-900">Purpose</span> <span className="text-slate-500">(shown to the tenant)</span>
          <input
            id={`${ids}-purpose`}
            value={purpose}
            maxLength={500}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="For example: check why stock counts look wrong"
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5"
          />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-900">How long</span>
          <Select value={duration} onChange={(e) => setDuration(Number(e.target.value) as SupportDuration)} className="mt-1 block rounded-md border border-slate-300 bg-white px-2 py-1.5">
            {SUPPORT_DURATIONS.map((m) => (
              <option key={m} value={m}>
                {durationLabel(m)}
              </option>
            ))}
          </Select>
          <span className="mt-1 block text-xs text-slate-500">Counted from now. It ends by itself after that.</span>
        </label>
      </div>
    </ConfirmDialog>
  );
}

/** Ends any open support session, yours or the other admin's, with a reason. The tenant is told. */
export function EndSupportDialog({ session, onClose }: { session: Pick<SupportSession, 'id' | 'companyName' | 'operatorName' | 'mine'>; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (reason: string) => supportAccessApi.end(session.id, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['support-sessions'] });
      toast.show('Support access ended.', 'success');
      onClose();
    },
  });
  return (
    <ConfirmDialog
      title="End support access"
      confirmLabel="End now"
      tone="danger"
      reason={{ required: true, maxLength: 500, label: 'Reason' }}
      busy={mutation.isPending}
      error={mutation.error ? errorMessage(mutation.error) : null}
      onConfirm={(reason) => mutation.mutate(reason)}
      onCancel={onClose}
    >
      <p>
        Ends {session.mine ? 'your' : `${session.operatorName}'s`} access to <strong>{session.companyName}</strong> at once. {session.companyName}'s administrators get
        an email.
      </p>
    </ConfirmDialog>
  );
}
