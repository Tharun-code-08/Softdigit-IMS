import type { ShiftWarning } from '@/hooks/use-hr-setup';
import { formatLength } from '../data/dates';
import { Banner, Note } from '../ui/basics';
import { TextField } from '../ui/fields';
import { lengthWhileTyping, type TimesForm } from './shift-form';
import { WARNING_TEXT } from './shift-times';

export function WarningList({ warnings }: { warnings: ShiftWarning[] }) {
  return warnings.map((warning) => <span key={warning} className="block">{WARNING_TEXT[warning]}</span>);
}

/** Start, end, rest and grace, with the hours of work and the legal limits worked out while typing. */
export function ShiftTimesFields({ form, errors, onChange }: { form: TimesForm; errors: Record<string, string>; onChange: (patch: Partial<TimesForm>) => void }) {
  const field = (key: keyof TimesForm) => ({ value: form[key], onChange: (value: string) => onChange({ [key]: value }), error: errors[key], autoComplete: 'off' });
  const length = lengthWhileTyping(form);
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Starts" trailing="clock" placeholder="09:00" {...field('starts')} />
        <TextField label="Ends" trailing="clock" placeholder="18:00" helper={length?.overnight ? 'Ends the next day.' : undefined} {...field('ends')} />
        <TextField label="Rest from" trailing="clock" placeholder="13:00" {...field('restFrom')} />
        <TextField label="Rest to" trailing="clock" placeholder="14:00" {...field('restTo')} />
      </div>
      <TextField label="Grace" inputMode="numeric" helper="Minutes after the start that do not count as late." {...field('graceMinutes')} />
      {length && <Note icon="clock">{formatLength(length.workMinutes)} of work, without the rest.</Note>}
      {length?.overnight && <Banner tone="info" title="This shift crosses midnight" message="The whole shift counts on the date it starts." />}
      {length && length.warnings.length > 0 && <Banner tone="warning" title="Over the legal limits. You can still save it." message={<WarningList warnings={length.warnings} />} />}
    </>
  );
}
