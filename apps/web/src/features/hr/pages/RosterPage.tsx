import { useState } from 'react';
import { cn } from '@/lib/cn';
import { useHr, useHrSave } from '../api/hooks';
import { addDays, eachDay, formatDayShort, formatWeek, mondayOf } from '../data/dates';
import type { RosterCell } from '../data/types';
import { useMe } from '../me';
import { Button, Card, EmptyState } from '../ui/basics';
import { ActionMenu, CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { PersonCell } from '../ui/table';
import { useParam } from '../ui/use-param';
import { RosterTabs } from '../roster/RosterTabs';
import { FIRST_SHOP, ShopField } from './shared';

const CELL: Record<RosterCell['kind'], string> = {
  shift: 'bg-hr-subtle',
  holiday: 'bg-hr-accent-subtle text-hr-accent',
  leave: 'bg-hr-info-bg text-hr-info',
  'week-off': 'text-hr-muted',
};
const cellLook = (cell: RosterCell) => (cell.kind === 'shift' && cell.label !== 'General' ? 'bg-hr-accent-subtle text-hr-accent' : CELL[cell.kind]);

export function RosterPage() {
  const { today } = useMe();
  const [week, setWeek] = useParam('week', mondayOf(today));
  const [shop, setShop] = useParam('shop', FIRST_SHOP);
  const [assign, setAssign] = useParam('assign');
  const roster = useHr('roster', week);
  const days = eachDay(week, addDays(week, 6));
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Roster' }]}
        title="Roster"
        subtitle="Who works which shift. The phone keeps the next 7 days, so changes reach people the next time the app opens."
        actions={<Button icon="plus" onClick={() => setAssign('yes')}>Assign shifts</Button>}
      />
      <RosterTabs />
      <div className="flex items-center gap-2">
        <Stepped what="week" onPrevious={() => setWeek(addDays(week, -7))} onNext={() => setWeek(addDays(week, 7))}>
          <DateField label="Week" hideLabel value={week} display={formatWeek(week)} onChange={(value) => setWeek(mondayOf(value))} className="w-[240px]" />
        </Stepped>
        <ShopField value={shop} onChange={setShop} />
      </div>
      <Loaded query={roster}>
        {(all) => {
          const rows = all.filter((row) => row.shopId === shop);
          if (!rows.length) return <EmptyState icon="people" title="Nobody works at this shop" body="Choose another shop to see its roster." />;
          return (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full table-fixed border-collapse">
                  <caption className="sr-only">Roster for {formatWeek(week)}</caption>
                  <colgroup><col />{days.map((day) => <col key={day} style={{ width: 116 }} />)}<col style={{ width: 12 }} /></colgroup>
                  <thead>
                    <tr className="hr-caption bg-hr-subtle text-left text-hr-muted [&>th]:font-normal">
                      <th scope="col" className="py-2.5 pl-4">Name</th>
                      {days.map((day) => <th key={day} scope="col" className={cn('px-1 py-2.5', day === today && 'text-hr-ink')}>{formatDayShort(day).slice(0, -4)}{day === today && ', today'}</th>)}
                      <td />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.employeeId} className="border-t border-hr-pressed">
                        <th scope="row" className="py-2 pl-4 text-left"><PersonCell name={row.name} /></th>
                        {row.cells.map((cell, index) => (
                          <td key={days[index]} className="px-1"><span className={cn('hr-foot-strong flex h-8 items-center justify-center truncate rounded-lg px-1', cellLook(cell))}>{cell.label}</span></td>
                        ))}
                        <td />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          );
        }}
      </Loaded>
      {assign && <AssignDialog onClose={() => setAssign(null)} from={addDays(mondayOf(today), 7)} />}
    </>
  );
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, index) => ({ value: String(index), label }));

function AssignDialog({ from: firstDay, onClose }: { from: string; onClose: () => void }) {
  const employees = useHr('employees');
  const shifts = useHr('shifts');
  const save = useHrSave('assignShifts', { done: 'Shifts assigned' });
  const [people, setPeople] = useState<string[]>([]);
  const [form, setForm] = useState({ shiftId: '', from: firstDay, to: addDays(firstDay, 5), weekOff: '0' });
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  const toggle = (id: string) => { save.reset(); setPeople((now) => (now.includes(id) ? now.filter((item) => item !== id) : [...now, id])); };
  const error = save.fieldError('people');
  const list = (employees.data ?? []).filter((employee) => employee.status !== 'archived');
  return (
    <Modal
      title="Assign shifts"
      subtitle="One shift for one person or many, for a range of days"
      busy={save.busy}
      onClose={onClose}
      onSubmit={() => save.mutate({ employeeIds: people, ...form }, { onSuccess: onClose })}
      footer={<><CancelButton busy={save.busy} onClick={onClose} /><Button type="submit" busy={save.busy && 'Assigning'} disabled={save.blocked}>Assign</Button></>}
    >
      <div role="group" aria-label="People" className="flex flex-col gap-1.5">
        <span className="hr-foot-strong">People</span>
        <div className={cn('flex min-h-[52px] items-center gap-2 rounded-hr-control border bg-hr-surface py-2 pl-3 pr-2', error ? 'border-hr-danger' : 'border-hr-control')}>
          <span className="flex min-w-0 flex-1 flex-wrap gap-2">
            {people.length === 0 && <span className="hr-body text-hr-muted">Choose people</span>}
            {people.map((id) => {
              const name = list.find((employee) => employee.id === id)?.name ?? id;
              return (
                <button key={id} type="button" aria-label={`Take out ${name}`} onClick={() => toggle(id)} className="hr-foot-strong inline-flex h-8 items-center gap-1.5 rounded-full bg-hr-accent-subtle px-3 text-hr-accent hover:bg-hr-accent-line">
                  {name}<HrIcon name="close" size={14} />
                </button>
              );
            })}
          </span>
          <ActionMenu
            trigger={<button type="button" aria-label="Choose people" className="inline-flex size-9 items-center justify-center rounded-full text-hr-muted hover:bg-hr-subtle"><HrIcon name="chevron-down" size={20} /></button>}
            items={list.map((employee) => ({ label: employee.name, checked: people.includes(employee.id), onSelect: () => toggle(employee.id) }))}
          />
        </div>
        {error && <p className="hr-foot flex items-center gap-1.5 text-hr-danger"><HrIcon name="warning" size={16} />{error}</p>}
      </div>
      <SelectField label="Shift" placeholder="Choose a shift" value={form.shiftId} onChange={(shiftId) => set({ shiftId })} options={(shifts.data ?? []).map((shift) => ({ value: shift.id, label: `${shift.name}, ${shift.starts} to ${shift.ends}` }))} error={save.fieldError('shift')} />
      <div className="grid grid-cols-2 gap-4">
        <DateField label="From" value={form.from} onChange={(from) => set({ from })} error={save.fieldError('from')} />
        <DateField label="To" value={form.to} onChange={(to) => set({ to })} error={save.fieldError('to')} />
      </div>
      <SelectField label="Week off" value={form.weekOff} onChange={(weekOff) => set({ weekOff })} options={WEEKDAYS} />
    </Modal>
  );
}
