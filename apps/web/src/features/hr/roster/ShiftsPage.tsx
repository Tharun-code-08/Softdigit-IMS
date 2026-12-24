import { useState } from 'react';
import { useShifts, useUpdateShift, type Shift, type ShiftVersion, type ShiftWarning } from '@/hooks/use-hr-setup';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatLength } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Button, EmptyState } from '../ui/basics';
import { RowMenu, type MenuItem } from '../ui/dialogs';
import { Checkbox } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { RosterTabs } from './RosterTabs';
import { AddShiftDialog, ChangeTimesDialog, RenameShiftDialog, TakeBackDialog } from './ShiftDialogs';
import { changeText, comingOf, currentOf, restText, shortDay } from './shift-text';
import { WarningList } from './ShiftTimesFields';

export function ShiftsPage() {
  const shifts = useShifts();
  const update = useUpdateShift();
  const canChange = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  const [edit, setEdit] = useParam('edit');
  const [archived, setArchived] = useParam('archived');
  const [changing, setChanging] = useState<Shift | null>(null);
  const [takingBack, setTakingBack] = useState<{ shift: Shift; version: ShiftVersion } | null>(null);
  const today = companyToday();

  async function setInArchive(shift: Shift, next: boolean) {
    try {
      await update.mutateAsync({ id: shift.id, archived: next });
      showActionSuccess({ message: next ? 'Shift archived' : 'Shift restored' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not change the shift') });
    }
  }

  function menu(shift: Shift): MenuItem[] {
    const editName: MenuItem = { label: 'Edit', icon: 'edit', onSelect: () => setEdit(shift.id) };
    // A shift in the archive cannot get new times.
    if (shift.archived) return [editName, { label: 'Restore', icon: 'refresh', onSelect: () => void setInArchive(shift, false) }];
    return [
      editName,
      { label: 'Change the times', icon: 'clock', onSelect: () => setChanging(shift) },
      ...comingOf(shift).map((version): MenuItem => ({ label: `Take back the change from ${shortDay(version.validFrom!, today)}`, icon: 'close', onSelect: () => setTakingBack({ shift, version }) })),
      { label: 'Archive', icon: 'minus', danger: true, onSelect: () => void setInArchive(shift, true) },
    ];
  }

  const columns: Column<Shift>[] = [
    { key: 'name', header: 'Shift', sortBy: (row) => row.name, cell: (row) => <ShiftCell shift={row} today={today} /> },
    { key: 'starts', header: 'Starts', width: 70, cell: (row) => currentOf(row).starts },
    { key: 'ends', header: 'Ends', width: 130, cell: (row) => { const { ends, overnight } = currentOf(row); return overnight ? `${ends}, next day` : ends; } },
    { key: 'rest', header: 'Rest', width: 110, cell: (row) => restText(currentOf(row)) },
    { key: 'grace', header: 'Grace', width: 80, cell: (row) => `${currentOf(row).graceMinutes} min` },
    { key: 'work', header: 'Hours of work', width: 110, cell: (row) => formatLength(currentOf(row).workMinutes) },
    ...(canChange ? [{ key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row: Shift) => <RowMenu name={row.name} items={menu(row)} /> }] : []),
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Shifts' }]}
        title="Shifts"
        subtitle="Start and end times, in the company’s time zone."
        actions={canChange && <Button icon="plus" onClick={() => setEdit('new')}>Add shift</Button>}
      />
      <RosterTabs />
      <Loaded query={shifts}>
        {(all) => {
          const rows = all.filter((shift) => archived || !shift.archived);
          const renaming = canChange && all.find((shift) => shift.id === edit);
          return (
            <>
              {all.some((shift) => shift.archived) && <Checkbox showLabel label="Show archived shifts" checked={Boolean(archived)} onChange={(on) => setArchived(on ? 'yes' : null)} />}
              {rows.length
                ? <DataTable caption="Shifts" columns={columns} rows={rows} rowKey={(row) => row.id} />
                : <EmptyState icon="clock" title={all.length ? 'No shifts in use' : 'No shifts yet'} body={canChange ? 'Add a shift with its start and end times.' : 'They are listed here once somebody adds one.'} />}
              {canChange && edit === 'new' && <AddShiftDialog onClose={() => setEdit(null)} />}
              {renaming && <RenameShiftDialog key={renaming.id} shift={renaming} onClose={() => setEdit(null)} />}
            </>
          );
        }}
      </Loaded>
      {changing && <ChangeTimesDialog shift={changing} onClose={() => setChanging(null)} />}
      {takingBack && <TakeBackDialog {...takingBack} onClose={() => setTakingBack(null)} />}
    </>
  );
}

/** The name, what the times of today break, and the changes that are coming. */
function ShiftCell({ shift, today }: { shift: Shift; today: string }) {
  const current = currentOf(shift);
  return (
    <>
      <span className="flex flex-wrap items-center gap-3">{shift.name}{shift.archived && <Badge status="archived" />}</span>
      <Warnings of={current.warnings} />
      {comingOf(shift).map((version, index, all) => (
        <span key={version.id}>
          <span className="hr-foot mt-1 block text-hr-muted">From {shortDay(version.validFrom!, today)}: {changeText(version, all[index - 1] ?? current)}</span>
          <Warnings of={version.warnings} />
        </span>
      ))}
    </>
  );
}

const Warnings = ({ of: warnings }: { of: ShiftWarning[] }) => (warnings.length > 0 && <span className="hr-foot mt-1 block text-hr-warning"><WarningList warnings={warnings} /></span>);
