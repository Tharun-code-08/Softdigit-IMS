import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { businessTemplateApi, type WorkspaceBusinessTemplate } from '@/lib/business-template-api';
import { Select } from '@/components/ui/Select';

const NONE = 'none';

/** The industry a workspace runs on. Workspaces cannot change it themselves: it is set here, with a reason that is kept in the audit trail. */
export function BusinessTemplatePanel({ companyId }: { companyId: string }) {
  const queryKey = ['tenant', companyId, 'business-template'];
  const template = useQuery({ queryKey, queryFn: () => businessTemplateApi.get(companyId) });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4" aria-label="Business template">
      <h2 className="mb-2 font-medium text-slate-900">Business template</h2>
      {template.isPending ? (
        <Skeleton className="h-20" />
      ) : template.isError ? (
        <InlineError error={template.error} onRetry={() => void template.refetch()} />
      ) : (
        <TemplateForm companyId={companyId} data={template.data} queryKey={queryKey} />
      )}
    </section>
  );
}

function TemplateForm({ companyId, data, queryKey }: { companyId: string; data: WorkspaceBusinessTemplate; queryKey: string[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const saved = data.template ?? NONE;
  const selected = picked ?? saved;
  const label = (key: string) => data.options.find((o) => o.key === key)?.label ?? key;

  const save = useMutation({
    mutationFn: () => businessTemplateApi.set(companyId, { template: selected === NONE ? null : selected, reason: reason.trim() }),
    onSuccess: (result) => {
      client.setQueryData(queryKey, result);
      setPicked(null);
      setReason('');
      toast.show('Business template changed', 'success');
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (selected !== saved && reason.trim() && !save.isPending) save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-3 text-sm">
      <p className="text-slate-600">
        {data.template ? (
          <>
            This workspace runs on <span className="font-medium text-slate-900">{label(data.template)}</span>.
          </>
        ) : (
          'This workspace has no business template (the standard behaviour).'
        )}{' '}
        The workspace cannot change this itself.
      </p>
      <label className="block">
        <span className="text-xs text-slate-500">Template</span>
        <Select
          value={selected}
          onChange={(e) => setPicked(e.target.value)}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none"
        >
          <option value={NONE}>None (standard)</option>
          {data.options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
      {selected !== NONE && data.behaviour[selected] && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">Switches on: {data.behaviour[selected]}</p>}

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
          <button type="submit" className={buttonClass('primary', 'sm')} disabled={!reason.trim() || save.isPending}>
            {save.isPending ? 'Saving…' : 'Change business template'}
          </button>
        </div>
      )}
      {save.isError && <InlineError error={save.error} />}
    </form>
  );
}
