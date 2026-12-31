import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { useMedia } from '@/lib/use-media';
import { PART_LABEL, setupProblems, versionInWords, type SetupProblem } from '@/lib/crm-setup-editing';
import { InWords } from './parts';
import { PublishPanel } from './PublishPanel';
import { QuestionList } from './QuestionList';
import { questionOf, SETUP_QUESTIONS } from './questions';
import { SetupHeader } from './SetupHeader';
import { TrialPanel } from './TrialPanel';
import { useCrmSetup, type SetupNote } from './useCrmSetup';

/** The CRM setup of one customer: SoftDigit's team answers the questions, tries them, and publishes a version. */
export function CrmSetupPage() {
  const { companyId = '' } = useParams();
  // Edits belong to one customer.
  return <CrmSetupEditor key={companyId} companyId={companyId} />;
}

function CrmSetupEditor({ companyId }: { companyId: string }) {
  const crm = useCrmSetup(companyId);
  const [current, setCurrent] = useState(SETUP_QUESTIONS[0].id);
  const [trying, setTrying] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // As the grid below: under this width the question opens under the list, out of sight.
  const oneColumn = useMedia('(max-width: 1023px)');
  const { data, view, busy, note, dirty } = crm;

  if (!data || !view) {
    if (crm.query.isError) return <InlineError error={crm.query.error} onRetry={() => crm.query.refetch()} />;
    return (
      <div className="space-y-4">
        <p role="status" className="sr-only">
          Loading the CRM setup…
        </p>
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const { live, draft, shops, customerGroups, templates } = data;
  const { setup, stale } = view;
  const problems = setupProblems(setup, shops, customerGroups);
  const question = SETUP_QUESTIONS.find((one) => one.id === current)!;
  const goTo = (id: string) => {
    setCurrent(id);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="space-y-4">
      <SetupHeader
        companyId={companyId}
        overview={data}
        busy={busy !== null}
        error={note?.from === 'go-back' && note.tone === 'error' ? note.text : null}
        onGoBack={crm.goBack}
      />
      {stale && draft && (
        <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          The live setup changed after this draft was made: it was {versionInWords(draft.basedOn)}, now it is {versionInWords(live.version)}. The draft would put back what changed since. Look at the parts marked Changed, then save the draft
          again before you publish.
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <QuestionList current={current} changed={view.changed} onPick={oneColumn ? goTo : setCurrent} />
        <div className="min-w-0 space-y-4">
          <section aria-labelledby="crm-question" className="card p-4 sm:p-5">
            <h2 id="crm-question" ref={heading} tabIndex={-1} className="scroll-mt-4 text-base font-semibold text-slate-900 outline-none">
              {question.title}
            </h2>
            <p className="mb-3 mt-0.5 text-sm text-slate-500">{question.text}</p>
            {question.step !== undefined ? (
              <InWords>
                Works from <strong>step {question.step}</strong>. {question.later}
              </InWords>
            ) : (
              <question.Editor setup={setup} live={live.document} shops={shops} customerGroups={customerGroups} templates={templates} change={crm.change} />
            )}
          </section>

          {/* Hidden, not taken away: closing one keeps what was typed in it. */}
          <Panel open={trying}>
            <TrialPanel companyId={companyId} setup={setup} shops={shops} blocked={problems.length > 0} />
          </Panel>
          <Panel open={previewing}>
            <PublishPanel
              key={live.version}
              overview={data}
              dirty={dirty}
              stale={stale}
              busy={busy !== null}
              publishing={busy === 'publish'}
              onPublish={async (reason) => {
                if ((await crm.publish(reason)) === 'done') setPreviewing(false);
              }}
            />
          </Panel>

          {/* Stays in sight with its messages, however long the question is. */}
          <div className="z-10 space-y-2 sm:sticky sm:bottom-3">
            {problems.length > 0 && <Problems problems={problems} onPick={goTo} />}
            {note && <Note note={note} busy={busy !== null} dirty={dirty} onLoadAgain={crm.loadAgain} />}
            <div className="card flex flex-wrap items-center gap-2 p-3 sm:px-4">
              <div className="min-w-0 flex-1 basis-56 text-sm">
                <p className="font-semibold text-slate-900">{draftInWords(draft?.changes.length ?? null)}</p>
                <p className="text-slate-500">The shop still works with {versionInWords(live.version)}.</p>
                {dirty && (
                  <p role="status" className="text-amber-800">
                    Not saved yet: {view.unsaved.map((part) => PART_LABEL[part]).join(', ')}.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {dirty && (
                  <button type="button" disabled={busy !== null} onClick={crm.undoEdits} className={buttonClass('ghost')}>
                    Undo my edits
                  </button>
                )}
                {draft && (
                  <button type="button" disabled={busy !== null} onClick={() => setDiscarding(true)} className={buttonClass('ghost')}>
                    Discard draft
                  </button>
                )}
                <button type="button" aria-expanded={trying} onClick={() => setTrying(!trying)} className={buttonClass('secondary')}>
                  Try with sample leads
                </button>
                <button type="button" disabled={(!dirty && !stale) || problems.length > 0 || busy !== null} onClick={() => void crm.save()} className={buttonClass(dirty || stale ? 'primary' : 'secondary')}>
                  {busy === 'save' ? 'Saving…' : 'Save draft'}
                </button>
                <button type="button" aria-expanded={previewing} onClick={() => setPreviewing(!previewing)} className={buttonClass(dirty || stale ? 'secondary' : 'primary')}>
                  Preview and publish
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {discarding && (
        <ConfirmDialog
          title="Discard the draft?"
          confirmLabel="Discard draft"
          tone="danger"
          busy={busy !== null}
          error={note?.from === 'discard' && note.tone === 'error' ? note.text : null}
          onCancel={() => setDiscarding(false)}
          onConfirm={async () => {
            if ((await crm.discard()) !== 'failed') setDiscarding(false);
          }}
        >
          The saved draft{dirty ? ' and your edits on this page are' : ' is'} thrown away. This cannot be undone. The shop keeps working with {versionInWords(live.version)}.
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Comes into sight when it opens: the button for it is in the bar, which may be far from it. */
function Panel({ open, children }: { open: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) box.current?.scrollIntoView({ block: 'start' });
  }, [open]);
  return (
    <div ref={box} hidden={!open} className="scroll-mt-4">
      {children}
    </div>
  );
}

function draftInWords(changes: number | null): string {
  if (changes === null) return 'No draft';
  if (changes === 0) return 'A draft is saved';
  return `${changes} ${changes === 1 ? 'change' : 'changes'} in the draft`;
}

function Problems({ problems, onPick }: { problems: SetupProblem[]; onPick: (id: string) => void }) {
  return (
    <div role="alert" className="max-h-40 overflow-y-auto rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <p className="font-medium">Fix this before you save:</p>
      <ul className="mt-1 space-y-1">
        {problems.map(({ part, message }, i) => (
          <li key={i}>
            <button type="button" onClick={() => onPick(questionOf(part)!.id)} className="text-left underline">
              {message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const NOTE_CLASS: Record<SetupNote['tone'], string> = {
  ok: 'bg-emerald-50 text-emerald-800',
  error: 'bg-red-50 text-red-700',
  conflict: 'bg-red-50 text-red-700',
};

/** A refused save can also come from what changed since the page was opened, such as a person who may no longer work leads. */
const mayBeOld = (note: SetupNote) => note.tone === 'conflict' || (note.from === 'save' && note.tone === 'error');

function Note({ note, busy, dirty, onLoadAgain }: { note: SetupNote; busy: boolean; dirty: boolean; onLoadAgain: (keepEdits: boolean) => void }) {
  return (
    <div role={note.tone === 'ok' ? 'status' : 'alert'} className={`flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-sm ${NOTE_CLASS[note.tone]}`}>
      <p className="min-w-0 flex-1 basis-60">
        {note.text}
        {note.tone === 'error' && mayBeOld(note) && ' The setup may have changed since you opened this page.'}
        {mayBeOld(note) && dirty && ' What you typed is still here. When you load again it stays, and saving it replaces those parts of the other version.'}
      </p>
      {mayBeOld(note) && (
        <span className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => onLoadAgain(true)} className={buttonClass('secondary', 'sm')}>
            Load again
          </button>
          {dirty && (
            <button type="button" disabled={busy} onClick={() => onLoadAgain(false)} className={buttonClass('ghost', 'sm')}>
              Load again without my edits
            </button>
          )}
        </span>
      )}
    </div>
  );
}
