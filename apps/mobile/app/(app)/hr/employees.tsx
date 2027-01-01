import { useState, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { HrEmployeeFilterSheet } from '@/components/hr/HrEmployeeFilterSheet';
import { HrEmployeeRow } from '@/components/hr/HrEmployeeRow';
import { HrInviteSheet } from '@/components/hr/HrInviteSheet';
import { HrList, HrListBar } from '@/components/hr/HrList';
import { HrListTools } from '@/components/hr/HrListTools';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, IconButton, KpiTile, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED, useDepartments, useEmployeesExport, useEmployeeSummary, useHrEmployees } from '@/hooks/use-hr-employees';
import { useLoginsOf, useLoginsOn } from '@/hooks/use-hr-logins';
import { useEmployeeShops, useHrSettingKeys } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { askedText, EMPLOYEE_RULES, INVITE_LIMIT, mayBeInvited, type EmployeeRow, type EmployeesAsked } from '@/lib/hr/employee-list';
import { employeeFormPage, employeeImportPage, employeePage } from '@/lib/hr/hr-pages';
import { people } from '@/lib/hr/payroll-format';
import { spacing } from '@/theme';

/** The staff: who works here, with the search and the filters of the website, which stand in the address. */
export default function HrEmployeesScreen() {
  const { holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      {holds('employee:read') ? <Employees /> : <EmptyState icon="lock-closed-outline" message="Staff records are for the people who may see them." />}
    </Screen>
  );
}

function Employees() {
  const { holds, changePeople } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const canChange = holds('employee:write');
  const canEdit = canChange && changePeople && !readOnly;
  const { asked, change, isFiltered, showAll } = useHrAddress(EMPLOYEE_RULES);
  const list = useHrEmployees(asked);
  const departments = useDepartments();
  const shops = useEmployeeShops(asked.shop !== undefined);
  const hasApp = useLoginsOn(canChange).data === true;
  const logins = useLoginsOf(list.rows.map(({ id }) => id), hasApp);
  const sender = useHrSender(STAFF_CHANGED);
  const [filtering, setFiltering] = useState(false);
  /** Who is chosen for an invitation, by id with the name: also those whom another search has taken off the screen. Null: nobody is being chosen. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, string> | null>(null);
  const [inviting, setInviting] = useState<{ id: string; name: string }[] | null>(null);

  function choose({ id, name }: EmployeeRow, isChosen: boolean) {
    setChosen((now) => {
      const next = new Map(now ?? []);
      if (isChosen) next.set(id, name);
      else next.delete(id);
      return next;
    });
  }
  const choiceOf = (row: EmployeeRow) => {
    if (!chosen) return undefined;
    const isChosen = chosen.has(row.id);
    return isChosen || mayBeInvited(row) ? { chosen: isChosen, onChange: (next: boolean) => choose(row, next) } : null;
  };
  const add = () => router.push(employeeFormPage());

  return (
    <>
      <Stack.Screen options={{ headerRight: canEdit ? () => <IconButton icon="add" variant="plain" accessibilityLabel="Add employee" onPress={add} /> : undefined }} />
      <HrList
        list={list}
        about="the employees"
        part={JSON.stringify(asked)}
        search={{ value: asked.search, placeholder: 'Search name, number, email or phone', onSearch: (search) => change({ search }) }}
        shown={askedText(asked, { departments: departments.data, shops: shops.data })}
        isFiltered={isFiltered}
        onShowAll={showAll}
        onFilter={() => setFiltering(true)}
        empty={{ icon: 'people-outline', title: 'No employees yet', message: 'Add your first employee to start the staff record.', ...(canEdit ? { actionLabel: 'Add employee', onAction: add } : {}) }}
        header={
          <Above
            count={list.rows.length}
            asked={asked}
            isFiltered={isFiltered}
            loginsFailed={logins.failed}
            onRetryLogins={logins.retry}
            onNotice={() => change({ status: 'ON_NOTICE' })}
            canImport={canEdit}
            onInvite={hasApp && !readOnly && !chosen ? () => setChosen(new Map()) : undefined}
          />
        }
        renderItem={(row) => <HrEmployeeRow row={row} login={logins.logins.get(row.id)} choice={choiceOf(row)} onOpen={() => router.push(employeePage(row.id))} />}
        bar={chosen ? (
          <HrListBar words={chosen.size === 0 ? 'Choose people in the list' : chosen.size > INVITE_LIMIT ? `${chosen.size} chosen. Choose up to ${INVITE_LIMIT} people at a time.` : `${chosen.size} chosen`}>
            <Button label="Stop choosing" variant="ghost" size="sm" fullWidth={false} onPress={() => setChosen(null)} />
            <Button label={chosen.size > 0 ? `Invite ${chosen.size}` : 'Invite'} size="sm" fullWidth={false} accessibilityLabel={`Invite ${people(chosen.size)} to the app`} disabled={chosen.size === 0 || chosen.size > INVITE_LIMIT} onPress={() => setInviting([...chosen].map(([id, name]) => ({ id, name })))} />
          </HrListBar>
        ) : null}
      >
        {/* `header` stands only above rows, and people are mostly imported while there is nobody yet. */}
        {canEdit && !isFiltered && list.view === 'empty' ? <View style={styles.import}><ImportButton /></View> : null}
      </HrList>
      {filtering ? <HrEmployeeFilterSheet asked={asked} departments={departments} onShow={({ status, department, shop, rows }) => change({ status, department, shop, rows })} onClose={() => setFiltering(false)} /> : null}
      {inviting ? <HrInviteSheet people={inviting} sender={sender} onInvited={() => setChosen(null)} onClose={() => setInviting(null)} /> : null}
    </>
  );
}

/** Above the first row: how many work here, and what can be done with the list. */
function Above({ count, asked, isFiltered, loginsFailed, onRetryLogins, onNotice, canImport, onInvite }: {
  /** The rows that are loaded so far. */
  count: number;
  asked: EmployeesAsked;
  isFiltered: boolean;
  loginsFailed: boolean;
  onRetryLogins: () => void;
  onNotice: () => void;
  canImport: boolean;
  onInvite?: () => void;
}): ReactElement {
  const summary = useEmployeeSummary();
  const { exporting, exportList } = useEmployeesExport();
  const { working, onNotice: leaving } = summary.data ?? {};
  return (
    <View style={styles.above}>
      {summary.isError && !summary.data ? <StaleNotice message="Could not load the head count." onRetry={() => void summary.refetch()} /> : !isFiltered ? (
        <View style={styles.tiles}>
          <KpiTile label="Working here" value={working ?? '…'} icon="people-outline" />
          <KpiTile label="On notice" value={leaving ?? '…'} icon="log-out-outline" tone="warning" onPress={onNotice} />
        </View>
      ) : null}
      {loginsFailed ? <StaleNotice message="Could not load who uses the phone app." onRetry={onRetryLogins} /> : null}
      <HrListTools hint={`${people(count)} loaded`} exporting={exporting} onExport={() => void exportList(asked)}>
        {onInvite ? <Button label="Invite to the app" icon="phone-portrait-outline" variant="secondary" size="sm" fullWidth={false} onPress={onInvite} /> : null}
        {canImport ? <ImportButton /> : null}
      </HrListTools>
    </View>
  );
}

/** For whoever may add people. It has the switch of the settings. */
function ImportButton() {
  const hasImport = (useHrSettingKeys().data ?? []).length > 0;
  return hasImport ? <Button label="Import" icon="document-attach-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel="Import employees from Excel" onPress={() => router.push(employeeImportPage)} /> : null;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  import: { marginBottom: spacing.sm },
  above: { gap: spacing.sm },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
