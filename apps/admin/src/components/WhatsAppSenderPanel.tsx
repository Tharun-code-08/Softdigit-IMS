import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { whatsAppSenderApi, type SenderOption, type WorkspaceSender } from '@/lib/whatsapp-sender-api';

const AUTOMATIC = 'auto';
const SOURCE_LABEL: Record<SenderOption['source'], string> = { PLATFORM: 'Softdigit account', OWN: 'Workspace’s own number', SHARED: 'Shared account' };

const name = (option: SenderOption) => `${option.verifiedName ?? 'WhatsApp number'}${option.displayPhone ? ` (${option.displayPhone})` : ''}`;

/** The Meta account this workspace's bills, invoices and receipts go from, and the switch between accounts. */
export function WhatsAppSenderPanel({ companyId }: { companyId: string }) {
  const queryKey = ['tenant', companyId, 'whatsapp-sender'];
  const sender = useQuery({ queryKey, queryFn: () => whatsAppSenderApi.get(companyId) });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4" aria-label="WhatsApp sender">
      <h2 className="mb-2 font-medium text-slate-900">WhatsApp sender</h2>
      {sender.isPending ? (
        <Skeleton className="h-20" />
      ) : sender.isError ? (
        <InlineError error={sender.error} onRetry={() => void sender.refetch()} />
      ) : (
        <SenderForm companyId={companyId} data={sender.data} queryKey={queryKey} />
      )}
    </section>
  );
}

function SenderForm({ companyId, data, queryKey }: { companyId: string; data: WorkspaceSender; queryKey: string[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const saved = data.choice ?? AUTOMATIC;
  const selected = picked ?? saved;
  const current = data.options.find((o) => o.phoneNumberId === data.current);
  const option = data.options.find((o) => o.phoneNumberId === selected);

  const check = useMutation({
    mutationFn: (phoneNumberId: string) => whatsAppSenderApi.checkTemplates(companyId, phoneNumberId),
    onSuccess: (result) => client.setQueryData(queryKey, result),
  });
  const save = useMutation({
    mutationFn: () => whatsAppSenderApi.set(companyId, { phoneNumberId: selected === AUTOMATIC ? null : selected, reason: reason.trim() }),
    onSuccess: (result) => {
      client.setQueryData(queryKey, result);
      setPicked(null);
      setReason('');
      toast.show('WhatsApp sender changed', 'success');
    },
    // A refusal has just sent Meta the missing templates, so their statuses are new.
    onError: () => void client.invalidateQueries({ queryKey }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (selected !== saved && reason.trim() && !save.isPending) save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-3 text-sm">
      <p className="text-slate-600">
        {current ? (
          <>
            Documents go from <span className="font-medium text-slate-900">{name(current)}</span>.
          </>
        ) : (
          'No account can send documents for this workspace.'
        )}
      </p>
      {data.platformMissing && <p className="text-amber-800">The Softdigit account is not set up on the server.</p>}

      <fieldset className="space-y-2">
        <legend className="sr-only">Account to send from</legend>
        <label className="flex items-start gap-2">
          <input type="radio" name="sender" className="mt-1" checked={selected === AUTOMATIC} onChange={() => setPicked(AUTOMATIC)} />
          <span>
            Automatic <span className="block text-xs text-slate-500">The workspace’s own number if connected, else the default account.</span>
          </span>
        </label>
        {data.options.map((o) => {
          const approved = o.templates.filter((t) => t.status === 'APPROVED').length;
          return (
            <label key={o.phoneNumberId} className="flex items-start gap-2">
              <input type="radio" name="sender" className="mt-1" checked={selected === o.phoneNumberId} onChange={() => setPicked(o.phoneNumberId)} />
              <span className="flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  {name(o)}
                  <StatusBadge
                    status={o.ready ? 'ready' : 'waiting'}
                    tone={o.ready ? 'success' : 'warning'}
                    label={`${approved} of ${o.templates.length} templates approved`}
                  />
                </span>
                <span className="block text-xs text-slate-500">{SOURCE_LABEL[o.source]}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {option && !option.ready && (
        <div className="space-y-1 rounded-md bg-amber-50 px-3 py-2">
          <ul className="text-xs text-amber-900">
            {option.templates.map((t) => (
              <li key={t.kind}>
                {t.label}: {t.status.toLowerCase().replace(/_/g, ' ')}
                {t.rejectedReason ? ` (${t.rejectedReason})` : ''}
              </li>
            ))}
          </ul>
          <button type="button" className={buttonClass('secondary', 'sm')} disabled={check.isPending} onClick={() => check.mutate(option.phoneNumberId)}>
            {check.isPending ? 'Asking Meta…' : 'Send templates to Meta and check approval'}
          </button>
        </div>
      )}
      {check.isError && <InlineError error={check.error} />}

      {selected !== saved && (
        <div className="space-y-2">
          <label className="block">
            <span className="text-xs text-slate-500">Reason</span>
            <input
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none"
            />
          </label>
          <button type="submit" className={buttonClass('primary', 'sm')} disabled={!reason.trim() || save.isPending || Boolean(option && !option.ready)}>
            {save.isPending ? 'Saving…' : 'Change sender'}
          </button>
        </div>
      )}
      {save.isError && <InlineError error={save.error} />}
    </form>
  );
}
