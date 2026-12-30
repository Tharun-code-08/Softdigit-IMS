import { useId, useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import type { SetupOverview } from '@/lib/crm-setup-api';
import { changedParts, REASON_LENGTH, versionInWords } from '@/lib/crm-setup-editing';
import { inputClass } from './parts';

type Props = { overview: SetupOverview; dirty: boolean; stale: boolean; busy: boolean; publishing: boolean; onPublish: (reason: string) => void };

export function PublishPanel({ overview, dirty, stale, busy, publishing, onPublish }: Props) {
  const { live, draft } = overview;
  const [reason, setReason] = useState('');
  const hintId = useId();
  const differs = draft !== null && changedParts(draft.document, live.document).length > 0;
  const wait = !draft
    ? 'Save the draft first. Only a saved draft can be published.'
    : dirty
      ? 'You have edits that are not saved. Save the draft first, so that you publish what you see.'
      : stale
        ? 'The live setup changed after this draft was made. Save the draft again first.'
        : !differs
          ? 'The draft is the same as the live setup. There is nothing to publish.'
          : null;
  const ready = wait === null && reason.trim().length >= REASON_LENGTH.min && !busy;

  return (
    <section aria-labelledby="crm-preview" className="card p-4 sm:p-5">
      <h2 id="crm-preview" className="text-base font-semibold text-slate-900">
        Changes from {versionInWords(live.version)}
      </h2>
      <p className="mt-0.5 text-sm text-slate-500">Leads that exist keep their status and owner.</p>
      {draft && draft.changes.length > 0 && (
        <div className="table-card mt-3">
          <table className="data-table">
            <thead>
              <tr>
                <th>Question</th>
                <th>Now live</th>
                <th>Draft</th>
              </tr>
            </thead>
            <tbody>
              {draft.changes.map((change) => (
                <tr key={change.question}>
                  <td className="text-slate-900">{change.question}</td>
                  <td className="text-slate-600">{change.live}</td>
                  <td className="font-medium text-slate-900">{change.draft}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && draft.changes.length === 0 && differs && <p className="mt-3 text-sm text-slate-600">Only small things changed that this table does not show, such as the name of an entry that is off.</p>}
      {wait && <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{wait}</p>}
      {draft && (
        <form
          noValidate
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) onPublish(reason.trim());
          }}
        >
          <label className="block text-sm font-medium text-slate-900">
            Why this change? (kept in the audit trail)
            <input value={reason} maxLength={REASON_LENGTH.max} aria-required="true" aria-describedby={hintId} onChange={(event) => setReason(event.target.value)} className={`${inputClass} mt-1 font-normal`} />
          </label>
          <p id={hintId} className="mt-1 text-xs text-slate-500">
            Needed. For example: asked by the owner by phone.
          </p>
          <div className="mt-3 text-right">
            <button type="submit" disabled={!ready} className={buttonClass('primary')}>
              {publishing ? 'Publishing…' : `Publish version ${live.version + 1}`}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
