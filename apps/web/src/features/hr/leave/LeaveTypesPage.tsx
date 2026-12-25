import { useState } from 'react';
import { useLeaveAvailable, useLeaveTypes, useUpdateLeaveType, type LeaveType, type LeaveVersion } from '@/hooks/use-leave';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatDate } from '../data/dates';
import { Badge, Button } from '../ui/basics';
import { RowMenu, type MenuItem } from '../ui/dialogs';
import { Checkbox } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { carryText, changeText, comingOf, currentOf, givenText, hasBalance, isByLaw, LATER_THAN_LAW } from './leave-text';
import { LeaveTabs } from './LeaveTabs';
import { ArchiveLeaveTypeDialog, RenameLeaveTypeDialog, TakeBackRulesDialog } from './LeaveTypeDialogs';
import { AddLeaveTypeDrawer, ChangeRulesDrawer } from './LeaveTypeDrawers';

/** The window that is open, and the type it is about. */
type Open = { what: 'ADD' } | { what: 'RENAME' | 'RULES' | 'ARCHIVE'; type: LeaveType } | { what: 'TAKE_BACK'; type: LeaveType; rules: LeaveVersion };

export function LeaveTypesPage() {
  const types = useLeaveTypes();
  const { from = null } = useLeaveAvailable(true).data ?? {};
  const update = useUpdateLeaveType();
  const [archived, setArchived] = useParam('archived');
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  async function restore({ id, version }: LeaveType) {
    try {
      await update.mutateAsync({ id, version, archived: false });
      showActionSuccess({ message: 'This leave type is in use again. It counts from today on.' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not change the leave type') });
    }
  }
  function menu(type: LeaveType): MenuItem[] {
    const rename: MenuItem = { label: 'Edit the name', icon: 'edit', onSelect: () => setOpen({ what: 'RENAME', type }) };
    if (type.archived) return [rename, { label: 'Take out of the archive', icon: 'refresh', onSelect: () => void restore(type) }];
    return [
      { label: 'Change the rules', icon: 'calendar', onSelect: () => setOpen({ what: 'RULES', type }) },
      rename,
      // A type needs rules, so its only ones stay.
      ...(type.versions.length > 1 ? comingOf(type) : []).map((rules): MenuItem => ({ label: `Take back the change from ${formatDate(rules.validFrom!)}`, icon: 'close', onSelect: () => setOpen({ what: 'TAKE_BACK', type, rules }) })),
      ...(isByLaw(type.kind) ? [] : [{ label: 'Archive', icon: 'minus' as const, danger: true, onSelect: () => setOpen({ what: 'ARCHIVE', type }) }]),
    ];
  }
  const columns: Column<LeaveType>[] = [
    { key: 'name', header: 'Leave type', sortBy: ({ name }) => name, cell: (type) => <TypeCell type={type} /> },
    { key: 'days', header: 'Days a year', width: 100, cell: (type) => currentOf(type).days || '—' },
    { key: 'given', header: 'Given', width: 190, cell: (type) => givenText(currentOf(type)) },
    { key: 'carried', header: 'Carried over', width: 130, cell: (type) => (hasBalance(type.kind) ? carryText(currentOf(type)) : '—') },
    { key: 'half', header: 'Half days', width: 80, cell: (type) => (currentOf(type).halfDays ? 'Yes' : 'No') },
    { key: 'people', header: 'People', width: 70, cell: ({ people }) => people },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (type) => <RowMenu name={type.name} items={menu(type)} /> },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave', to: '/hr/leave/balances' }, { label: 'Leave types' }]}
        title="Leave types"
        subtitle="How many days each type gives, and when. No rule can be below the law."
        actions={<Button icon="plus" onClick={() => setOpen({ what: 'ADD' })}>Add leave type</Button>}
      />
      <LeaveTabs />
      <NotUpToDate query={types} />
      <Loaded query={types}>
        {(all) => (
          <>
            {all.some((type) => type.archived) && <Checkbox showLabel label="Show archived leave types" checked={Boolean(archived)} onChange={(on) => setArchived(on ? 'yes' : null)} />}
            <DataTable caption="Leave types" columns={columns} rows={all.filter((type) => archived || !type.archived)} rowKey={({ id }) => id} />
            {open?.what === 'ADD' && <AddLeaveTypeDrawer types={all} from={from} onClose={close} />}
          </>
        )}
      </Loaded>
      {open?.what === 'RENAME' && <RenameLeaveTypeDialog type={open.type} onClose={close} />}
      {open?.what === 'RULES' && <ChangeRulesDrawer type={open.type} from={from} onClose={close} />}
      {open?.what === 'ARCHIVE' && <ArchiveLeaveTypeDialog type={open.type} onClose={close} />}
      {open?.what === 'TAKE_BACK' && <TakeBackRulesDialog type={open.type} rules={open.rules} onClose={close} />}
    </>
  );
}

/** The name, what the rules of today break, and the changes that are coming. */
function TypeCell({ type }: { type: LeaveType }) {
  const current = currentOf(type);
  return (
    <>
      <span className="flex flex-wrap items-center gap-3">{type.name}{type.archived && <Badge status="archived" />}</span>
      {type.shortName !== type.name && <span className="hr-foot block text-hr-muted">{type.shortName}</span>}
      <Warning rules={current} />
      {!type.archived && comingOf(type).map((rules, at, all) => (
        <span key={rules.id}>
          <span className="hr-foot mt-1 block text-hr-muted">From {formatDate(rules.validFrom!)}{rules === current ? '' : `: ${changeText(rules, all[at - 1] ?? current)}`}</span>
          {rules !== current && <Warning rules={rules} />}
        </span>
      ))}
    </>
  );
}

const Warning = ({ rules }: { rules: LeaveVersion }) => (rules.warnings.includes('LATER_THAN_LAW') && <span className="hr-foot mt-1 block text-hr-warning">{LATER_THAN_LAW}</span>);
