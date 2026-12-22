import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatTile } from '@/components/ui/StatTile';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { aiApi, type AiRange, type FreeAnswerControls, type LearnedMode, type SharedAnswer } from '@/lib/ai-api';
import { errorMessage } from '@/lib/api';
import { usd } from '@/lib/overview-api';
import { Select } from '@/components/ui/Select';

const LEARNED_LABEL: Record<LearnedMode, string> = {
  off: 'Off: nothing is kept or served',
  shadow: 'Measure only: kept and compared, the AI still answers',
  enforce: 'Serve stored answers',
};

const reasonField = { required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket reference' };

function useChange(onDone: () => void) {
  const toast = useToast();
  const queryClient = useQueryClient();
  return {
    onSuccess: async (message: string) => {
      await queryClient.invalidateQueries({ queryKey: ['ai-answers'] });
      toast.show(message, 'success');
      onDone();
    },
  };
}

function ControlsDialog({ current, onClose }: { current: FreeAnswerControls; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [next, setNext] = useState(current);
  const change = useChange(onClose);
  const save = useMutation({
    mutationFn: (reason: string) => aiApi.setFreeAnswerControls({ ...next, reason, requestId }),
    onSuccess: () => change.onSuccess('Saved. Every server follows within 15 seconds.'),
  });
  return (
    <ConfirmDialog
      title="Free answers"
      confirmLabel="Save"
      reason={reasonField}
      busy={save.isPending}
      error={save.error ? errorMessage(save.error) : null}
      onConfirm={(reason) => save.mutate(reason)}
      onCancel={onClose}
    >
      <div className="space-y-3 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={next.enabled} onChange={(e) => setNext({ ...next, enabled: e.target.checked })} className="mt-0.5" />
          <span>
            Answer common questions without the AI
            <span className="block text-xs text-slate-500">Turning this off sends every question to the AI again.</span>
          </span>
        </label>
        <div>
          <label htmlFor="learned-mode" className="block text-xs font-medium text-slate-700">
            Stored AI answers
          </label>
          <Select
            id="learned-mode"
            value={next.learned ?? ''}
            onChange={(e) => setNext({ ...next, learned: (e.target.value || null) as LearnedMode | null })}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5"
          >
            <option value="">Server default</option>
            {(Object.keys(LEARNED_LABEL) as LearnedMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {LEARNED_LABEL[mode]}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={next.sharing} onChange={(e) => setNext({ ...next, sharing: e.target.checked })} className="mt-0.5" />
          <span>
            Share agreed answers with every workspace
            <span className="block text-xs text-slate-500">Only answers three or more workspaces were given to the same general question.</span>
          </span>
        </label>
      </div>
    </ConfirmDialog>
  );
}

function RetireDialog({ answer, onClose }: { answer: SharedAnswer; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const change = useChange(onClose);
  const retire = useMutation({
    mutationFn: (reason: string) => aiApi.retireAnswer(answer.id, { reason, requestId }),
    onSuccess: () => change.onSuccess('Retired. It will not be served or learnt again.'),
  });
  return (
    <ConfirmDialog
      title="Retire this answer"
      confirmLabel="Retire"
      tone="danger"
      reason={reasonField}
      busy={retire.isPending}
      error={retire.error ? errorMessage(retire.error) : null}
      onConfirm={(reason) => retire.mutate(reason)}
      onCancel={onClose}
    >
      <p className="break-words text-sm">
        <span className="font-medium">{answer.question}</span>
        <span className="mt-1 block text-slate-600">{answer.answer.replace(/\*\*/g, '')}</span>
      </p>
    </ConfirmDialog>
  );
}

/** Questions answered without a model call, the answers shared with every workspace, and the switches for both. */
export function FreeAnswersCard({ days }: { days: AiRange }) {
  const summary = useQuery({ queryKey: ['ai-answers', 'summary', days], queryFn: () => aiApi.freeAnswerSummary(days) });
  const cache = useQuery({ queryKey: ['ai-answers', 'cache'], queryFn: aiApi.answerCache });
  const [editing, setEditing] = useState(false);
  const [retiring, setRetiring] = useState<SharedAnswer | null>(null);
  const error = summary.error ?? cache.error;
  const s = summary.data;
  const c = cache.data;
  const learned = c ? (c.controls.learned ?? (c.defaultLearned as LearnedMode)) : null;

  return (
    <section className="space-y-2" aria-labelledby="free-answers-title">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="free-answers-title" className="text-base font-semibold text-slate-900">
            Free answers
          </h2>
          <p className="text-xs text-slate-500">Questions answered without the AI. The saving is an estimate at the average cost of a paid question.</p>
        </div>
        {c && (
          <button type="button" className={buttonClass('secondary')} onClick={() => setEditing(true)}>
            Change
          </button>
        )}
      </div>
      {error && <InlineError error={error} />}
      {!error && (!s || !c) && <Skeleton className="h-24" />}
      {s && c && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Answered free" value={s.free.toLocaleString()} />
            <StatTile label="Share of questions" value={`${s.freePercent}%`} />
            <StatTile label="Estimated saving" value={usd(Math.round(s.estimatedSavedUsd * 1_000_000))} />
            <StatTile label="Shared answers" value={c.shared.filter((a) => a.status === 'ACTIVE').length.toLocaleString()} />
          </div>
          <p className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <StatusBadge status={c.controls.enabled ? 'ON' : 'OFF'} tone={c.controls.enabled ? 'success' : 'danger'} label={c.controls.enabled ? 'On' : 'Off'} />
            <span>Stored answers: {learned && LEARNED_LABEL[learned]}.</span>
            <span>
              {c.stats.companyEntries.toLocaleString()} kept inside single workspaces.
              {c.stats.agreement !== null && ` Compared ${c.stats.compared.toLocaleString()} times with a fresh answer: ${Math.round(c.stats.agreement * 100)}% alike.`}
            </span>
          </p>
          <ul className="space-y-2">
            {c.shared.length === 0 && <li className="rounded-md border border-slate-200 bg-white px-3 py-3 text-sm text-slate-500">No answer is shared yet.</li>}
            {c.shared.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-slate-200 bg-white p-3 text-sm">
                <div className="min-w-0 flex-1 basis-64 break-words">
                  <p className="font-medium text-slate-900">{a.question}</p>
                  <p className="mt-1 text-slate-600">{a.answer.replace(/\*\*/g, '')}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Served {a.hits.toLocaleString()} times · {a.downVotes} thumbs-down{a.status === 'RETIRED' ? ' · retired' : ''}
                  </p>
                </div>
                {a.status !== 'RETIRED' && (
                  <button type="button" className={buttonClass('secondary')} onClick={() => setRetiring(a)}>
                    Retire
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && c && <ControlsDialog current={c.controls} onClose={() => setEditing(false)} />}
      {retiring && <RetireDialog answer={retiring} onClose={() => setRetiring(null)} />}
    </section>
  );
}
