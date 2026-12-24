import { useRef, useState } from 'react';
import { useRemoveHoliday, useSaveHoliday, type Holiday, type HolidayKind } from '@/hooks/use-hr-setup';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDay } from '../data/dates';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, ChoiceCards, SelectField, TextArea, TextField } from '../ui/fields';
import { ALL_SHOPS, HOLIDAY_KIND } from './holiday-text';
import { NO_PROBLEM, saveProblem } from './save-problem';

const KINDS = (['NATIONAL', 'FESTIVAL'] as const).map((value) => ({ value, title: HOLIDAY_KIND[value] }));
const APPLIES_TO = [{ value: 'all', label: ALL_SHOPS }, { value: 'chosen', label: 'Chosen shops' }];
const REASON_MISSING = 'Write why. The paid days of that time change.';

function ReasonField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: string }) {
  return <TextArea label="Reason" helper="The day is in the past, so the paid days change. The reason stands in the change history." value={value} onChange={onChange} error={error} />;
}

type Named = { id: string; name: string };

export function HolidayDialog({ holiday, year, shops, onClose, onSaved }: { holiday: Holiday | undefined; year: number; shops: Named[]; onClose: () => void; onSaved: (date: string) => void }) {
  const save = useSaveHoliday();
  const [form, setForm] = useState(() => ({
    date: holiday?.date ?? '', name: holiday?.name ?? '', kind: holiday?.kind ?? ('FESTIVAL' as HolidayKind), allShops: holiday?.allShops ?? true, shopIds: holiday?.shops.map((shop) => shop.id) ?? [], reason: '',
  }));
  const [problem, setProblem] = useState(NO_PROBLEM);
  // Around midnight the server can already have the next day, and then asks for a reason this window did not.
  const [reasonAsked, setReasonAsked] = useState(false);
  const dateBox = useRef<HTMLDivElement>(null);
  // While the year is typed the browser already gives dates, such as in the year 2.
  const day = yearProblem(form.date, FIRST_PAYROLL_YEAR) ? '' : form.date;
  const needsReason = reasonAsked || holiday?.past || (day !== '' && day < companyToday());
  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }));
  // A shop that is closed by now is not in the list any more, but the holiday may still name it.
  const choices = [...shops, ...(holiday?.shops ?? []).filter((shop) => !shops.some((active) => active.id === shop.id))];

  function problems(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!day) found.date = form.date ? yearProblem(form.date, FIRST_PAYROLL_YEAR) : 'Choose a date.';
    if (!form.name.trim()) found.name = 'Enter a name.';
    if (!form.allShops && form.shopIds.length === 0) found.shopIds = 'Choose at least one shop.';
    if (needsReason && !form.reason.trim()) found.reason = REASON_MISSING;
    return { ...found, ...unfinishedInputs(dateBox.current) };
  }

  async function submit() {
    const fields = problems();
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      const { date, name, kind, allShops, shopIds, reason } = form;
      await save.mutateAsync({ id: holiday?.id, date, name: name.trim(), kind, allShops, shopIds: allShops ? [] : shopIds, ...(needsReason && { reason: reason.trim() }) });
      showActionSuccess({ message: 'Holiday saved' });
      onSaved(date);
    } catch (err: unknown) {
      const refused = saveProblem(err, ['date', 'name', 'reason', form.allShops ? 'allShops' : 'shopIds']);
      if (refused.fields.reason) setReasonAsked(true);
      setProblem(refused);
    }
  }

  return (
    <Modal
      title={holiday ? 'Edit holiday' : 'Add holiday'}
      subtitle={day.slice(0, 4) || String(year)}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>{holiday ? 'Save' : 'Add holiday'}</Button></>}
    >
      <div ref={dateBox}><TextField label="Date" name="date" type="date" value={form.date} onChange={(date) => set({ date })} error={problem.fields.date} /></div>
      <TextField label="Name" placeholder="Enter a name" autoComplete="off" value={form.name} onChange={(name) => set({ name })} error={problem.fields.name} />
      <ChoiceCards legend="Kind" quietLegend columns={2} value={form.kind} onChange={(kind) => set({ kind })} choices={KINDS} />
      <SelectField label="Applies to" value={form.allShops ? 'all' : 'chosen'} onChange={(value) => set({ allShops: value === 'all' })} options={APPLIES_TO} error={problem.fields.allShops} />
      {!form.allShops && <ShopChoice shops={choices} chosen={form.shopIds} onChange={(shopIds) => set({ shopIds })} error={problem.fields.shopIds} />}
      {needsReason && <ReasonField value={form.reason} onChange={(reason) => set({ reason })} error={problem.fields.reason} />}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

function ShopChoice({ shops, chosen, onChange, error }: { shops: Named[]; chosen: string[]; onChange: (ids: string[]) => void; error?: string }) {
  return (
    <div role="group" aria-label="Shops" className="flex flex-col gap-3">
      {shops.map((shop) => (
        <Checkbox key={shop.id} showLabel label={shop.name} checked={chosen.includes(shop.id)} onChange={(on) => onChange(on ? [...chosen, shop.id] : chosen.filter((id) => id !== shop.id))} />
      ))}
      {error && <p role="alert" className="hr-foot text-hr-danger">{error}</p>}
    </div>
  );
}

export function RemoveHolidayDialog({ holiday, onClose }: { holiday: Holiday; onClose: () => void }) {
  const remove = useRemoveHoliday();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [reasonAsked, setReasonAsked] = useState(false);
  const needsReason = reasonAsked || holiday.past;

  async function submit() {
    const fields: Record<string, string> = needsReason && !reason.trim() ? { reason: REASON_MISSING } : {};
    setProblem({ fields, window: '' });
    if (fields.reason) return;
    try {
      await remove.mutateAsync({ id: holiday.id, ...(needsReason && { reason: reason.trim() }) });
      showActionSuccess({ message: 'Holiday removed' });
      onClose();
    } catch (err: unknown) {
      const refused = saveProblem(err, ['reason']);
      if (refused.fields.reason) setReasonAsked(true);
      setProblem(refused);
    }
  }

  return (
    <Modal
      title={`Remove ${holiday.name}?`}
      subtitle={formatDay(holiday.date)}
      busy={remove.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={remove.isPending} onClick={onClose} /><Button type="submit" look="danger" busy={remove.isPending && 'Removing'}>Remove</Button></>}
    >
      <p className="hr-body">{holiday.past ? 'It becomes a working day after all, so the paid days of that time change.' : 'It becomes a working day again. People on the roster will need to check in, and leave on this day will be counted.'}</p>
      {needsReason && <ReasonField value={reason} onChange={setReason} error={problem.fields.reason} />}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
