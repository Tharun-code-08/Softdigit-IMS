import clsx from 'clsx';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { SetupPart } from '@/lib/crm-setup-editing';
import { SETUP_QUESTIONS } from './questions';

export function QuestionList({ current, changed, onPick }: { current: string; changed: SetupPart[]; onPick: (id: string) => void }) {
  return (
    <nav aria-label="CRM setup" className="card min-w-0 p-1.5">
      <ul>
        {SETUP_QUESTIONS.map((question) => (
          <li key={question.id}>
            <button
              type="button"
              aria-pressed={question.id === current}
              onClick={() => onPick(question.id)}
              className={clsx(
                'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm',
                question.id === current ? 'bg-accent font-semibold text-accent-foreground' : 'text-slate-800 hover:bg-slate-100',
              )}
            >
              <span className="w-4 shrink-0 text-right text-slate-500">{question.number}</span>
              <span className="min-w-0 flex-1">{question.title}</span>
              {question.step !== undefined ? (
                <StatusBadge status="STEP" label={`Step ${question.step}`} />
              ) : (
                question.parts.some((part) => changed.includes(part)) && <StatusBadge status="CHANGED" tone="warning" label="Changed" />
              )}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
