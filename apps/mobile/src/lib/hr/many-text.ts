import type { HrApproval } from '@/lib/hr/approval-line';
import { punchOf } from '@/lib/hr/approval-text';
import { punchName } from '@/lib/hr/day-text';
import { PAY_NOTE } from '@/lib/hr/extra-text';
import { togetherOf, type LineAnswered } from '@/lib/hr/together';

/** The words of the window that decides many lines of one kind. The website's AnswerDialog and ConfirmExtraDialog. */

/** "requests", "check-ins". The kind CHECK_IN also has check-outs that HR has to look at. */
function things(lines: readonly HrApproval[], count = lines.length): string {
  const end = count === 1 ? '' : 's';
  const kind = lines[0]?.kind;
  if (kind === 'EXTRA_TIME') return `line${end} of extra time`;
  if (kind === 'CHECK_OUT') return `check-out${end}`;
  if (kind !== 'CHECK_IN') return `request${end}`;
  const names = new Set(lines.map((line) => { const punch = punchOf(line); return punch ? punchName(punch) : 'check-in'; }));
  return names.size === 1 ? `${[...names][0]}${end}` : 'check-ins and check-outs';
}

const DONE: Record<string, string> = { Approve: 'approved', Accept: 'accepted', Confirm: 'confirmed' };
const verbOf = (lines: readonly HrApproval[], yes: boolean) => {
  const label = yes ? togetherOf(lines[0]?.kind)?.yes ?? 'Approve' : 'Reject';
  return { label, done: DONE[label] ?? 'rejected' };
};

function whatFollows(lines: readonly HrApproval[], yes: boolean): string[] {
  switch (lines[0]?.kind) {
    case 'CORRECTION':
      return [yes ? 'Then the times they ask for count, and the days are worked out again with them.' : 'Then the days stay as they are.'];
    case 'LEAVE':
      return [yes ? 'Then the days count as leave, in Attendance and in the balances.' : 'Then the days stay as they are, and nothing is taken from the balances.'];
    case 'PERMISSION':
      return [yes ? 'Then the time they are away counts as permission, as far as they were really away.' : 'Then time away counts as late, early or missed.'];
    case 'CHECK_OUT':
      return ['Then the automatic time counts as the end of the work of each day.'];
    case 'EXTRA_TIME':
      return ['Each line is confirmed with all of its minutes. To confirm less, open one line by itself. When the times of the day change, it comes back to HR.', PAY_NOTE];
    default:
      return [yes ? 'Then they count, and the days are worked out again with them.' : 'Then they no longer count, and the days are worked out again without them. They stay on record.'];
  }
}

export type ManyWords = { title: string; label: string; follows: string[]; warning: string | null; /** Null: nothing is asked for. */ field: { label: string; hint: string; required: boolean } | null };

export function manyWords(lines: readonly HrApproval[], yes: boolean): ManyWords {
  const kind = lines[0]?.kind;
  const { label } = verbOf(lines, yes);
  const isRequest = kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION';
  const isManager = lines.some(({ waitingFor }) => waitingFor?.as === 'MANAGER');
  // The server asks for one when somebody was refused at the phone at first.
  const required = !yes || (kind === 'CHECK_IN' && lines.some((line) => punchOf(line)?.state === 'REFUSED'));
  // A result by hand takes the pay, whatever the times are.
  const hasHandResult = (kind === 'CHECK_IN' || (kind === 'CORRECTION' && yes)) && lines.some(({ day }) => day?.corrected?.result);
  return {
    title: `${label} ${lines.length} ${things(lines)}?`,
    label: `${label} ${lines.length}`,
    follows: [...whatFollows(lines, yes), ...(isManager ? ['You decide in place of the managers who have them, and they are told.'] : [])],
    warning: hasHandResult ? 'HR has set the result of some of these days. That result stays until somebody undoes it, whatever the times are.' : null,
    field: !required && !isRequest ? null : {
      label: required ? 'Reason' : 'Answer',
      hint: !required ? 'Not required. The person can read it.' : yes ? 'Required. It stands in the change history.' : 'Required. The person can read it.',
      required,
    },
  };
}

/** After the times a person asked for, a day can still wait for something else. */
const isOpen = ({ line, problem, after }: LineAnswered) => line.kind === 'CORRECTION' && problem === null && after?.waiting === true;

/** What the page has to say afterwards: `refused` and `open` stay on screen, and without them the title is enough. */
export function manyOutcome(answered: readonly LineAnswered[], yes: boolean): { title: string; notDone: string; refused: LineAnswered[]; open: LineAnswered[] } {
  const lines = answered.map(({ line }) => line);
  const { done } = verbOf(lines, yes);
  const refused = answered.filter(({ problem }) => problem !== null);
  const count = lines.length - refused.length;
  return {
    title: refused.length > 0 ? `${count} of ${lines.length} ${things(lines)} ${done}` : `${count} ${things(lines)} ${done}`,
    notDone: `Not ${done}: ${refused.length}`,
    refused,
    open: yes ? answered.filter(isOpen) : [],
  };
}
