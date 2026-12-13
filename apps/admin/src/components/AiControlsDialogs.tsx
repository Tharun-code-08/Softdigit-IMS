import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { aiApi, centsToDollars, dollarsToCents, TENANT_MODE_LABEL, type AiControls, type TenantAiControl, type TenantAiMode } from '@/lib/ai-api';
import { errorMessage } from '@/lib/api';
import { usd } from '@/lib/overview-api';

const inputClass = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm';

function useSaveControls(onDone: () => void, message: string) {
  const [requestId] = useState(() => crypto.randomUUID());
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { controls: AiControls; reason: string }) => aiApi.setControls({ ...args.controls, reason: args.reason, requestId }),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['ai-controls'] }), queryClient.invalidateQueries({ queryKey: ['ai-report'] })]);
      toast.show(message, 'success');
      onDone();
    },
  });
}

function DollarField({ label, hint, value, onChange, invalid }: { label: string; hint: string; value: string; onChange: (v: string) => void; invalid: boolean }) {
  const id = `budget-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-slate-700">
        {label}
      </label>
      <div className="flex items-center gap-1">
        <span className="mt-1 text-slate-500" aria-hidden="true">
          $
        </span>
        <input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} aria-describedby={`${id}-hint`} className={inputClass} placeholder="No cap" />
      </div>
      <p id={`${id}-hint`} className={`mt-0.5 text-xs ${invalid ? 'text-red-700' : 'text-slate-500'}`}>
        {invalid ? 'Enter dollars, such as 250 or 49.50, up to $1,000,000.' : hint}
      </p>
    </div>
  );
}

/**
 * Budgets, the reduced-service cap and the backup-provider switch. The emergency stops are kept as they are here and
 * changed only from their own dialog. Amounts are US dollars per calendar month, India time.
 */
export function AiBudgetsDialog({ controls, supportEnvMicros, onClose }: { controls: AiControls; supportEnvMicros: number | null; onClose: () => void }) {
  const [globalText, setGlobal] = useState(centsToDollars(controls.globalBudgetCents));
  const [assistantText, setAssistant] = useState(centsToDollars(controls.assistantBudgetCents));
  const [supportText, setSupport] = useState(centsToDollars(controls.supportBudgetCents));
  const [reduced, setReduced] = useState(String(controls.reducedDailyRequests));
  const [preferBackup, setPreferBackup] = useState(controls.preferBackup);
  const save = useSaveControls(onClose, 'AI budgets and controls saved. Every server uses them within 15 seconds.');
  const g = dollarsToCents(globalText);
  const a = dollarsToCents(assistantText);
  const s = dollarsToCents(supportText);
  const r = /^\d+$/.test(reduced.trim()) ? Number(reduced) : NaN;
  const reducedOk = Number.isInteger(r) && r >= 1 && r <= 10_000;
  const valid = g !== undefined && a !== undefined && s !== undefined && reducedOk;

  return (
    <ConfirmDialog
      title="AI budgets and controls"
      confirmLabel="Save"
      disabled={!valid}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket or incident reference' }}
      busy={save.isPending}
      error={save.error ? errorMessage(save.error) : null}
      onConfirm={(reason) =>
        valid && save.mutate({ controls: { ...controls, globalBudgetCents: g!, assistantBudgetCents: a!, supportBudgetCents: s!, reducedDailyRequests: r, preferBackup }, reason })
      }
      onCancel={onClose}
    >
      <div className="space-y-3">
        <p>Monthly caps on SoftDigit&apos;s AI cost, estimated from the pricing table. When a cap is reached the assistant stops answering and support chats go to a person. Leave a box empty for no cap.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <DollarField label="All AI" hint="Every purpose together." value={globalText} onChange={setGlobal} invalid={g === undefined} />
          <DollarField label="Tenant assistant" hint="In-app and WhatsApp." value={assistantText} onChange={setAssistant} invalid={a === undefined} />
          <DollarField
            label="Support bot"
            hint={supportEnvMicros !== null ? `Empty: the server default, ${usd(supportEnvMicros)}.` : 'Empty: the server default.'}
            value={supportText}
            onChange={setSupport}
            invalid={s === undefined}
          />
        </div>
        <div>
          <label htmlFor="reduced-daily" className="block text-xs font-medium text-slate-700">
            Questions a day in reduced service
          </label>
          <input id="reduced-daily" inputMode="numeric" value={reduced} onChange={(e) => setReduced(e.target.value)} aria-invalid={!reducedOk} className={`${inputClass} sm:w-40`} />
          <p className={`mt-0.5 text-xs ${reducedOk ? 'text-slate-500' : 'text-red-700'}`}>For the whole workspace, 1 to 10,000. Reduced service also turns off reading photos and PDFs.</p>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={preferBackup} onChange={(e) => setPreferBackup(e.target.checked)} className="mt-0.5 accent-slate-900" />
          <span>
            Answer with the backup provider first
            <span className="block text-xs text-slate-500">For an outage of the main provider. Needs a backup set up on the server; without one this does nothing.</span>
          </span>
        </label>
      </div>
    </ConfirmDialog>
  );
}

/** Turns the emergency stop on (choose what to stop, type STOP) or off. Support always reaches a person either way. */
export function EmergencyStopDialog({ controls, onClose }: { controls: AiControls; onClose: () => void }) {
  const resuming = controls.assistantStopped || controls.supportStopped;
  const [assistant, setAssistant] = useState(true);
  const [support, setSupport] = useState(true);
  const save = useSaveControls(onClose, resuming ? 'AI is running again.' : 'AI stopped. Every server stops within 15 seconds.');
  const next = resuming ? { ...controls, assistantStopped: false, supportStopped: false } : { ...controls, assistantStopped: assistant, supportStopped: support };

  return (
    <ConfirmDialog
      title={resuming ? 'Resume AI' : 'Emergency stop'}
      confirmLabel={resuming ? 'Resume AI' : 'Stop AI'}
      tone={resuming ? 'default' : 'danger'}
      requireText={resuming ? undefined : 'STOP'}
      disabled={!resuming && !assistant && !support}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'What happened, and any incident reference' }}
      busy={save.isPending}
      error={save.error ? errorMessage(save.error) : null}
      onConfirm={(reason) => save.mutate({ controls: next, reason })}
      onCancel={onClose}
    >
      {resuming ? (
        <p>
          Turns the {[controls.assistantStopped && 'tenant assistant', controls.supportStopped && 'support bot'].filter(Boolean).join(' and ')} back on. Budgets and tenant
          settings still apply.
        </p>
      ) : (
        <div className="space-y-3">
          <p>Stops AI calls at once on every server (within 15 seconds). Nothing else in the product changes.</p>
          <fieldset className="space-y-2">
            <legend className="sr-only">What to stop</legend>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={assistant} onChange={(e) => setAssistant(e.target.checked)} className="mt-0.5 accent-red-700" />
              <span>
                Tenant assistant
                <span className="block text-xs text-slate-500">In-app and WhatsApp. People are told the assistant is paused.</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={support} onChange={(e) => setSupport(e.target.checked)} className="mt-0.5 accent-red-700" />
              <span>
                Support bot
                <span className="block text-xs text-slate-500">New support messages go straight to the human queue.</span>
              </span>
            </label>
          </fieldset>
        </div>
      )}
    </ConfirmDialog>
  );
}

const MODE_HELP: Record<TenantAiMode, string> = {
  normal: 'Their own limits and allowances apply.',
  reduced: 'No photos or PDFs, and a daily question cap for the whole workspace.',
  paused: 'No Ask AI on web or phone, and the WhatsApp assistant answers nothing. Support chat still works.',
};

/** One tenant's platform AI setting: off, reduced service and a monthly cost cap. */
export function TenantAiDialog({ companyId, companyName, current, onClose }: { companyId: string; companyName: string; current: TenantAiControl; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [mode, setMode] = useState<TenantAiMode>(current.mode);
  const [capText, setCap] = useState(centsToDollars(current.monthlyCostCentsLimit));
  const toast = useToast();
  const queryClient = useQueryClient();
  const cap = dollarsToCents(capText);
  const save = useMutation({
    mutationFn: (reason: string) => aiApi.setTenant(companyId, { mode, monthlyCostCentsLimit: cap ?? null, reason, requestId }),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['tenant-ai', companyId] }), queryClient.invalidateQueries({ queryKey: ['ai-controls'] })]);
      toast.show(`${companyName[0].toUpperCase()}${companyName.slice(1)}: AI set to ${TENANT_MODE_LABEL[mode].toLowerCase()}${cap ? `, capped at ${usd(cap * 10_000)} a month` : ''}.`, 'success');
      onClose();
    },
  });

  return (
    <ConfirmDialog
      title={`AI for ${companyName}`}
      confirmLabel="Save"
      tone={mode === 'paused' ? 'danger' : 'default'}
      disabled={cap === undefined}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket reference. The tenant sees the change, not the reason.' }}
      busy={save.isPending}
      error={save.error ? errorMessage(save.error) : null}
      onConfirm={(reason) => save.mutate(reason)}
      onCancel={onClose}
    >
      <div className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-slate-700">Service</legend>
          {(['normal', 'reduced', 'paused'] as const).map((m) => (
            <label key={m} className="flex items-start gap-2">
              <input type="radio" name="tenant-ai-mode" checked={mode === m} onChange={() => setMode(m)} className="mt-0.5 accent-slate-900" />
              <span>
                {TENANT_MODE_LABEL[m]}
                <span className="block text-xs text-slate-500">{MODE_HELP[m]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <DollarField
          label="Monthly cost cap"
          hint="The assistant stops for this tenant once its in-app and WhatsApp cost reaches it. Empty: no platform cap."
          value={capText}
          onChange={setCap}
          invalid={cap === undefined}
        />
      </div>
    </ConfirmDialog>
  );
}

/** On a tenant's AI allowance page: the platform's AI setting for that tenant, with a button to change it. */
export function TenantAiControlCard({ companyId }: { companyId: string }) {
  const [editing, setEditing] = useState(false);
  const query = useQuery({ queryKey: ['tenant-ai', companyId], queryFn: () => aiApi.tenant(companyId) });
  const t = query.data;
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4" aria-labelledby="tenant-ai-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="tenant-ai-heading" className="text-sm font-semibold text-slate-900">
            Platform AI setting
          </h3>
          <p className="text-xs text-slate-600">Set by SoftDigit, on top of the tenant&apos;s own limits. Support chat is never affected.</p>
        </div>
        <button type="button" className={buttonClass('secondary', 'sm')} disabled={!t} onClick={() => setEditing(true)}>
          Change…
        </button>
      </div>
      {query.isError && <p role="alert" className="mt-2 text-sm text-red-700">{errorMessage(query.error)}</p>}
      {t && (
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">Service</dt>
            <dd>
              <StatusBadge status={t.mode.toUpperCase()} tone={t.mode === 'paused' ? 'danger' : t.mode === 'reduced' ? 'warning' : 'success'} label={TENANT_MODE_LABEL[t.mode].toLowerCase()} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Monthly cost cap</dt>
            <dd className="text-slate-900">{t.monthlyCostCentsLimit === null ? 'None' : usd(t.monthlyCostCentsLimit * 10_000)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Used this month</dt>
            <dd className="text-slate-900">{t.spentMicros === null ? '—' : `${usd(t.spentMicros)}${t.percent !== null ? ` (${t.percent}%)` : ''}`}</dd>
          </div>
        </dl>
      )}
      {editing && t && <TenantAiDialog companyId={companyId} companyName="this tenant" current={t} onClose={() => setEditing(false)} />}
    </section>
  );
}
