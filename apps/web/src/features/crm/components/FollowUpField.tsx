import { useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NOT_PLANNED, dayFromToday, plannedFor, type DayTime } from '../when';
import { Chips } from './bits';

type Quick = 'today' | 'tomorrow' | 'three' | 'pick' | 'none';
const DAYS = { today: 0, tomorrow: 1, three: 3 } as const;
const OPTIONS: { value: Quick; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'three', label: 'In 3 days' },
  { value: 'pick', label: 'Pick a date' },
  { value: 'none', label: 'Not now' },
];

/** When to get back to somebody: a few common days, or any day and time. */
export function FollowUpField({ value, onChange, label = 'Next follow-up', optional = true }: { value: DayTime; onChange: (value: DayTime) => void; label?: string; optional?: boolean }) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const near = (['today', 'tomorrow', 'three'] as const).find((one) => dayFromToday(DAYS[one]) === value.day);
  const chosen: Quick = picking ? 'pick' : (near ?? (value.day ? 'pick' : 'none'));

  const choose = (quick: Quick) => {
    setPicking(quick === 'pick');
    if (quick === 'none') onChange(NOT_PLANNED);
    else if (quick !== 'pick') onChange(plannedFor(dayFromToday(DAYS[quick])));
  };

  return (
    <div className="space-y-3">
      <Chips label={label} options={optional ? OPTIONS : OPTIONS.filter((one) => one.value !== 'none')} value={!optional && chosen === 'none' ? null : chosen} onChange={choose} />
      {chosen !== 'none' ? (
        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-day`}>Date</Label>
            <Input id={`${id}-day`} type="date" min={dayFromToday(0)} value={value.day} onChange={(e) => onChange(e.target.value ? { ...plannedFor(e.target.value), ...(value.time && value.day ? { time: value.time } : {}) } : { ...value, day: '' })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-time`}>Time</Label>
            <Input id={`${id}-time`} type="time" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
