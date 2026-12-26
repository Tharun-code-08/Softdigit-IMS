
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { PermissionOnly, Protected } from '@/routes/guards';
import { ApprovalsPage } from './approvals/ApprovalsPage';
import { AttendanceMonthPage } from './attendance/AttendanceMonthPage';
import { AttendancePage } from './attendance/AttendancePage';
import { SelfieCheckPage } from './attendance/SelfieCheckPage';
import { useHrCan } from './door/use-hr-can';
import { EmployeeFormPage } from './employees/EmployeeFormPage';
import { EmployeePage } from './employees/EmployeePage';
import { EmployeesPage } from './employees/EmployeesPage';
import { HistoryPage } from './history/HistoryPage';
import { HomePage } from './home/HomePage';
import { HrLayout } from './HrLayout';
import { ImportPage } from './import/ImportPage';
import { AwayPage } from './leave/AwayPage';
import { BalancesPage } from './leave/BalancesPage';
import { LeaveCalendarPage } from './leave/LeaveCalendarPage';
import { LeaveStarted, LeaveSwitch } from './leave/LeaveSwitch';
import { LeaveTypesPage } from './leave/LeaveTypesPage';
import { OpeningImportPage } from './leave/OpeningImportPage';
import { RequestsPage } from './leave/RequestsPage';
import { YearEndPage } from './leave/YearEndPage';
import { PrivacyNoticePage } from './notice/PrivacyNoticePage';

// Features from both branches
import { DuesPage } from './dues/DuesPage';
import { MonthClosePage } from './months/MonthClosePage';

import { PayChangesPage } from './payroll/changes/PayChangesPage';
import { PermissionPage } from './permission/PermissionPage';
import { ComponentsPage } from './payroll/ComponentsPage';
import { OpeningTotalsImportPage } from './payroll/opening/OpeningTotalsImportPage';
import { OpeningTotalsPage } from './payroll/opening/OpeningTotalsPage';
import { RunPage } from './payroll/RunPage';
import { RunsPage } from './payroll/RunsPage';
import { PaySetupPage } from './payroll/setup/PaySetupPage';
import { StructuresPage } from './payroll/StructuresPage';
import { JoinersLeaversPage, ReportPage } from './reports/ReportPage';
import { AttendanceSwitch } from './roster/AttendanceSwitch';
import { HolidaysPage } from './roster/HolidaysPage';
import { RosterPage } from './roster/RosterPage';
import { ShiftsPage } from './roster/ShiftsPage';
import { ShopRulesPage } from './roster/ShopRulesPage';
import { PayReportPage } from './reports/PayReportPage';
import { RolesPage } from './roles/RolesPage';
import { CoversPage } from './salary/CoversPage';
import { CompanyPage } from './settings/CompanyPage';
import { DepartmentsPage } from './settings/DepartmentsPage';
import { LeaveSettingsPage } from './settings/LeaveSettingsPage';
import { SettingsSwitch } from './settings/SettingsSwitch';
import { SetupListPage } from './setup/SetupListPage';
import { ButtonLink, EmptyState } from './ui/basics';
import { Loaded } from './ui/page';
import './hr.css';

const allowed = (permission: string, page: ReactNode) => (
  <PermissionOnly permission={permission}>{page}</PermissionOnly>
);

/** The HR module, mounted at `/hr/*` by AppRoutes. */
export function HrApp() {
  return (
    <Routes>
      <Route element={<Protected><HrLayout /></Protected>}>
        <Route index element={<HomePage />} />

        {/* Employees */}
        <Route path="employees" element={<EmployeesPage />} />
        <Route path="employees/new" element={allowed('employee:write', <PeopleForm />)} />
        <Route path="employees/import" element={allowed('employee:write', <Import />)} />
        <Route path="employees/:id" element={<EmployeePage />} />
        <Route path="employees/:id/edit" element={allowed('employee:write', <PeopleForm />)} />
        <Route path="history" element={allowed('employee:write', <HistoryPage />)} />
        <Route path="setup" element={allowed('employee:write', <SetupList />)} />

        {/* Settings */}
        <Route path="settings/privacy-notice" element={allowed('employee:write', <PrivacyNoticePage />)} />
        <Route path="settings/roles" element={<RolesPage />} />
        <Route path="settings" element={allowed('employee:write', <SettingsSwitch />)}>
          <Route index element={<Navigate to="/hr/settings/company" replace />} />
          <Route path="company" element={<CompanyPage />} />
          <Route path="departments" element={<DepartmentsPage />} />
          <Route path="leave" element={<LeaveSettingsPage />} />
        </Route>

        {/* Payroll */}
        <Route path="payroll" element={allowed('payroll:read', <RunsPage />)} />
        <Route path="payroll/runs/:month" element={allowed('payroll:read', <RunPage />)} />
        <Route path="payroll/structures" element={allowed('payroll:read', <StructuresPage />)} />
        <Route path="payroll/components" element={allowed('payroll:read', <ComponentsPage />)} />
        <Route path="payroll/covers" element={allowed('payroll:read', <CoversPage />)} />
        <Route path="statutory" element={allowed('payroll:read', <DuesPage />)} />
        <Route path="payroll/setup" element={allowed('payroll:read', <PaySetupPage />)} />
        <Route path="payroll/changes" element={allowed('payroll:read', <PayChangesPage />)} />
        <Route path="payroll/opening" element={allowed('payroll:read', <OpeningTotalsPage />)} />
        <Route path="payroll/opening/import" element={allowed('payroll:manage', <OpeningTotalsImportPage />)} />

        {/* Attendance */}
        <Route element={allowed('employee:write', <Attendance />)}>
          <Route path="attendance" element={<AttendancePage />} />
          <Route path="attendance/month" element={<AttendanceMonthPage />} />
          <Route path="attendance/selfies" element={allowed('attendance:private', <SelfieCheckPage />)} />
        </Route>

        {/* Approvals */}
        <Route element={allowed('employee:write', <Approvals />)}>
          <Route path="approvals" element={<ApprovalsPage />} />
        </Route>

        {/* Payroll reports from feat/hr-pay-reports */}
        <Route
          path="reports/salary-register"
          element={allowed('payroll:read', <PayReportPage report="salary-register" />)}
        />
        <Route
          path="reports/cost-by-shop"
          element={allowed('payroll:read', <PayReportPage report="cost-by-shop" />)}
        />

        {/* Month Close from deploy */}
        <Route
          path="month-close"
          element={allowed('employee:write', <MonthClose />)}
        />

        {/* Employee reports */}
        <Route
          path="reports/joiners-and-leavers"
          element={allowed('employee:write', <JoinersLeavers />)}
        />

        <Route element={allowed('employee:write', <Reports />)}>
          <Route path="reports" element={<ReportPage report="attendance" />} />
          <Route path="reports/late" element={<ReportPage report="late" />} />
          <Route path="reports/absent" element={<ReportPage report="absent" />} />
        </Route>

        {/* Roster */}
        <Route element={allowed('employee:read', <AttendanceSwitch />)}>
          <Route path="roster" element={<RosterPage />} />
          <Route path="roster/shifts" element={<ShiftsPage />} />
          <Route path="roster/holidays" element={<HolidaysPage />} />
          <Route path="roster/shops" element={<ShopRulesPage />} />
        </Route>

        {/* Leave */}
        <Route element={allowed('employee:write', <Leave />)}>
          <Route path="leave" element={<Navigate to="/hr/leave/requests" replace />} />
          <Route path="leave/types" element={<LeaveTypesPage />} />
          <Route path="leave/permission" element={<PermissionPage />} />

          <Route element={<LeaveStarted />}>
            <Route path="leave/requests" element={<RequestsPage />} />
            <Route path="leave/calendar" element={<LeaveCalendarPage />} />
            <Route path="leave/away" element={<AwayPage />} />
            <Route path="leave/balances" element={<BalancesPage />} />
            <Route path="leave/year-end" element={<YearEndPage />} />
            <Route path="leave/balances/import" element={<OpeningImportPage />} />
          </Route>
        </Route>

        {/* 404 */}
        <Route
          path="*"
          element={<PageNotFound to="/hr/employees" label="Open employees" />}
        />
      </Route>
    </Routes>
  );
}

/** In a company with an HR role an Admin may look at people, but not change them. */
const PeopleForm = () => (
  <ForPeople>
    <EmployeeFormPage />
  </ForPeople>
);

const MonthClose = () => (
  <ForPeople>
    <MonthClosePage />
  </ForPeople>
);

const Import = () => (
  <ForPeople>
    <ImportSwitch />
  </ForPeople>
);

function ForPeople({ children }: { children: ReactNode }) {
  if (useHrCan().changePeople) return children;

  return (
    <ForHr
      title="You can look, but not change"
      body="Only the Owner and HR can change staff records."
    />
  );
}

/** The import has the switch of the settings, `hr-people`. */
function ImportSwitch() {
  return (
    <Loaded query={useHrSettings()}>
      {(settings) =>
        settings ? (
          <ImportPage />
        ) : (
          <EmptyState
            icon="people"
            title="The import is not switched on"
            body="Once it is switched on for your company, you can add many people at once from an Excel file."
            action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>}
          />
        )
      }
    </Loaded>
  );
}

/** The same switch: the joining day and the last day belong to the job history. */
function JoinersLeavers() {
  const settings = useHrSettings();

  if (!useHrCan().changePeople) return <ReportsForHr />;

  return (
    <Loaded query={settings}>
      {(list) =>
        list ? (
          <JoinersLeaversPage />
        ) : (
          <EmptyState
            icon="people"
            title="This report is not switched on"
            body="Once it is switched on for your company, you see here who joined and who left."
            action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>}
          />
        )
      }
    </Loaded>
  );
}

/** Nor does the server show them attendance. */
function Attendance() {
  if (useHrCan().changePeople) {
    return <AttendanceSwitch title="Attendance" tabs={null} />;
  }

  return (
    <ForHr
      title="Attendance is for the Owner and HR"
      body="Ask the Owner or HR when you need to know something about it."
    />
  );
}

function Approvals() {
  if (useHrCan().changePeople) {
    return <AttendanceSwitch title="Approvals" tabs={null} />;
  }

  return (
    <ForHr
      title="Approvals are for the Owner and HR"
      body="Ask the Owner or HR when something waits too long."
    />
  );
}

function Reports() {
  if (useHrCan().changePeople) {
    return <AttendanceSwitch title="Reports" tabs={null} />;
  }

  return <ReportsForHr />;
}

const ReportsForHr = () => (
  <ForHr
    title="Reports are for the Owner and HR"
    body="Ask the Owner or HR when you need one."
  />
);

/** It names people whose records are not complete. */
function SetupList() {
  if (useHrCan().changePeople) return <SetupListPage />;

  return (
    <ForHr
      title="The setup list is for the Owner and HR"
      body="They see there what is still missing before each part can start."
    />
  );
}

function Leave() {
  if (useHrCan().changePeople) return <LeaveSwitch />;

  return (
    <ForHr
      title="Leave is for the Owner and HR"
      body="Ask the Owner or HR when you need to know something about it."
    />
  );
}

function ForHr({ title, body }: { title: string; body: string }) {
  return (
    <EmptyState
      icon="lock"
      title={title}
      body={body}
      action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>}
    />
  );
}

function PageNotFound({ to, label }: { to: string; label: string }) {
  return (
    <EmptyState
      icon="search"
      title="This page does not exist"
      body="The link may be old or mistyped."
      action={<ButtonLink to={to}>{label}</ButtonLink>}
    />
  );
}
