import type { ResultLine } from '@/hooks/use-attendance';
import { formatDay } from '../data/dates';
import { monthDayText } from './day-text';

export const NOT_DONE = 'That was not possible. Try again.';

type ResultLinesProps = {
  label: string;
  /** `about`: another heading than the name and the day. */
  lines: (ResultLine & { about?: string })[];
  /** The days are changed already, so it says before and now. */
  isDone?: boolean;
};

/** What the server says about each day: what it becomes, or why not. A list that scrolls, so the keyboard has to reach it. */
export function ResultLines({ label, lines, isDone }: ResultLinesProps) {
  return (
    <ul aria-label={label} tabIndex={0} className="hr-sub max-h-60 shrink-0 overflow-y-auto">
      {/* Two check-ins of one day are two lines. */}
      {lines.map((line, index) => (
        <li key={index} className="border-t border-hr-pressed py-3 first:border-t-0">
          <p className="font-semibold">{line.about ?? `${line.name}, ${formatDay(line.date)}`}</p>
          {line.ok && line.before && line.after ? (
            <>
              <p className="text-hr-muted">{isDone ? 'Before' : 'Now'}: {monthDayText(line.before)}</p>
              <p>{isDone ? 'Now' : 'Then'}: {monthDayText(line.after)}</p>
            </>
          ) : <p className="text-hr-danger">{line.problem ?? NOT_DONE}</p>}
        </li>
      ))}
    </ul>
  );
}
