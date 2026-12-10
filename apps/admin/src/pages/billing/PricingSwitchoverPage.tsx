import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import {
  SWITCHOVER_STEPS,
  defaultNoticeOn,
  effectiveOn,
  pricingSwitchoverApi,
  type SwitchoverResult,
  type SwitchoverStep,
} from '@/lib/pricing-switchover-api';

const inputClass = 'rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';

const STEP_TEXT: Record<SwitchoverStep, { title: string; what: string }> = {
  extend_ending_periods: {
    title: 'Extend paid periods that end before the new prices apply',
    what: 'Every paying workspace whose period ends before the day the new prices apply gets that period extended, free, to that day. Periods that already end later are left alone.',
  },
  extend_running_trials: {
    title: 'Give running trials the new 15 days',
    what: 'A trial that is running gets 15 days counted from its own start. A trial never gets shorter.',
  },
  cancel_open_checkouts: {
    title: 'Cancel checkouts opened at the old prices',
    what: 'Checkouts that were started at the old prices and not paid are cancelled, so nobody pays an old price after the switch.',
  },
  send_notice: {
    title: 'Email the price notice to paying workspaces',
    what: 'The owner (and billing contact) of each paying workspace gets the notice once. It goes out when you run this for real, not on the notice day you pick, so run it on that day. A repeat does not email anyone twice.',
  },
};

const STEP_LABEL: Record<SwitchoverStep, string> = {
  extend_ending_periods: 'Paid periods extended',
  extend_running_trials: 'Running trials extended',
  cancel_open_checkouts: 'Open checkouts cancelled',
  send_notice: 'Price notices sent',
};

const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function ResultTable({ result }: { result: SwitchoverResult }) {
  const rows = SWITCHOVER_STEPS.filter((s) => result.steps[s]);
  return (
    <div className="space-y-3" data-testid="switchover-result">
      <p className="text-sm text-slate-700">
        {result.dryRun
          ? `Preview only, nothing was changed. Notice on ${longDay(result.noticeOn)}; the new prices would apply from ${longDay(result.effectiveOn)}.`
          : `Done. Notice on ${longDay(result.noticeOn)}; the new prices apply from ${longDay(result.effectiveOn)}.`}
      </p>
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{result.dryRun ? 'What a real run would touch' : 'What the run changed'}</caption>
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Step</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Matched</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Changed</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Skipped</th>
              <th scope="col" className="px-3 py-2 font-medium">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((s) => {
              const r = result.steps[s]!;
              return (
                <tr key={s}>
                  <th scope="row" className="px-3 py-1.5 font-normal">{STEP_LABEL[s]}</th>
                  <td className="px-3 py-1.5 text-right tabular-nums" aria-label={`${STEP_LABEL[s]}, matched`}>{r.matched}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums" aria-label={`${STEP_LABEL[s]}, changed`}>{r.changed}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums" aria-label={`${STEP_LABEL[s]}, skipped`}>{r.skipped ?? 0}</td>
                  <td className="px-3 py-1.5 text-slate-600">{r.note ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {result.dryRun && <p className="text-xs text-slate-500">A preview always shows 0 changed: it only counts what a real run would touch.</p>}
    </div>
  );
}

/** Real-run confirmation: a reason and the notice date typed back. One request id per dialog, so a retry is the same request. */
function RunForRealDialog({ steps, noticeOn, onDone, onClose }: { steps: SwitchoverStep[]; noticeOn: string; onDone: (r: SwitchoverResult) => void; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const toast = useToast();
  const run = useMutation({
    mutationFn: (reason: string) => pricingSwitchoverApi.run({ reason, requestId, steps, noticeOn, dryRun: false }),
    onSuccess: (result) => {
      toast.show('Pricing switch-over steps ran', 'success');
      onDone(result);
    },
  });
  const effective = effectiveOn(noticeOn);
  return (
    <ConfirmDialog
      title="Run the switch-over steps for real?"
      confirmLabel="Run for real"
      tone="danger"
      requireText={noticeOn}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket reference' }}
      busy={run.isPending}
      error={run.error ? errorMessage(run.error) : null}
      onConfirm={(reason) => run.mutate(reason)}
      onCancel={onClose}
    >
      <p>
        This changes customer data now{steps.includes('send_notice') ? ' and emails paying workspaces' : ''}. Notice day {noticeOn}
        {effective ? `, new prices from ${effective}` : ''}. Steps: {steps.map((s) => STEP_TEXT[s].title).join('; ')}.
      </p>
    </ConfirmDialog>
  );
}

export function PricingSwitchoverPage() {
  const [steps, setSteps] = useState<SwitchoverStep[]>([...SWITCHOVER_STEPS]);
  const [noticeOn, setNoticeOn] = useState(() => defaultNoticeOn());
  const [result, setResult] = useState<SwitchoverResult | null>(null);
  const [confirming, setConfirming] = useState(false);

  const effective = effectiveOn(noticeOn);
  const ready = steps.length > 0 && effective !== null;

  const preview = useMutation({
    // The API asks for a reason and an id even on a preview; nothing is recorded for a dry run.
    mutationFn: () => pricingSwitchoverApi.run({ reason: 'Dry run preview', requestId: crypto.randomUUID(), steps, noticeOn, dryRun: true }),
    onSuccess: setResult,
  });

  const clear = () => {
    setResult(null);
    preview.reset();
  };
  const toggle = (step: SwitchoverStep) => {
    setSteps((current) => (current.includes(step) ? current.filter((s) => s !== step) : SWITCHOVER_STEPS.filter((s) => s === step || current.includes(s))));
    clear();
  };

  return (
    <section className="space-y-6">
      <PageHeader
        title="Pricing switch-over"
        description="The one-time steps that go with the 2027 prices: give customers notice, protect what they already paid for, and clear old-price checkouts. Each step can be run on its own and is safe to repeat."
      />

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <fieldset className="space-y-3">
          <legend className="font-semibold">Steps</legend>
          {SWITCHOVER_STEPS.map((step) => (
            <label key={step} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={steps.includes(step)} onChange={() => toggle(step)} />
              <span>
                <span className="font-medium">{STEP_TEXT[step].title}</span>
                <span className="block text-slate-600">{STEP_TEXT[step].what}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="flex flex-wrap items-end gap-4 text-sm">
          <label className="space-y-1">
            <span className="block font-medium">Notice date</span>
            <input
              className={inputClass}
              type="date"
              value={noticeOn}
              onChange={(e) => {
                setNoticeOn(e.target.value);
                clear();
              }}
            />
          </label>
          <p className="pb-2 text-slate-700" data-testid="effective-date">
            {effective ? (
              <>
                New prices apply from <strong>{longDay(effective)}</strong> ({effective}), 30 days after the notice. Every paid period is extended to at least that day.
              </>
            ) : (
              'Pick the day the notice goes out.'
            )}
          </p>
        </div>

        <p className="text-xs text-slate-500">
          A preview (dry run) changes nothing: it only counts what each step would touch. The Pricing flag (&apos;new-pricing&apos; on the Feature flags page) is switched separately; this page never turns it on or off.
        </p>

        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass('secondary')} disabled={!ready || preview.isPending} onClick={() => preview.mutate()}>
            {preview.isPending ? 'Counting…' : 'Preview (dry run)'}
          </button>
          <button type="button" className={buttonClass('danger')} disabled={!ready} onClick={() => setConfirming(true)}>
            Run for real
          </button>
        </div>
        {steps.length === 0 && <p className="text-xs text-slate-500">Tick at least one step.</p>}
        {preview.error && <InlineError error={preview.error} />}
      </div>

      {result && <ResultTable result={result} />}
      {result && !result.dryRun && (
        <p className="text-sm text-slate-700">The Pricing flag (&apos;new-pricing&apos;) is switched separately, on the Feature flags page. Nothing here changed it.</p>
      )}

      {confirming && (
        <RunForRealDialog
          steps={steps}
          noticeOn={noticeOn}
          onClose={() => setConfirming(false)}
          onDone={(r) => {
            setConfirming(false);
            setResult(r);
          }}
        />
      )}
    </section>
  );
}
