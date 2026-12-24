import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { lazyPage } from '@/lib/lazy-page';
import { PermissionOnly, Protected } from '@/routes/guards';
import { AttendanceMonthPage } from './attendance/AttendanceMonthPage';
import { AttendancePage } from './attendance/AttendancePage';
import { SelfieCheckPage } from './attendance/SelfieCheckPage';
import { EmployeeFormPage } from './employees/EmployeeFormPage';
import { EmployeePage } from './employees/EmployeePage';
import { EmployeesPage } from './employees/EmployeesPage';
import { HistoryPage } from './history/HistoryPage';
import { HrLayout } from './HrLayout';
import { ComponentsPage } from './payroll/ComponentsPage';
import { RunPage } from './payroll/RunPage';
import { RunsPage } from './payroll/RunsPage';
import { StructuresPage } from './payroll/StructuresPage';
import { AttendanceSwitch } from './roster/AttendanceSwitch';
import { HolidaysPage } from './roster/HolidaysPage';
import { RosterPage } from './roster/RosterPage';
import { ShiftsPage } from './roster/ShiftsPage';
import { ShopRulesPage } from './roster/ShopRulesPage';
import { ButtonLink, EmptyState } from './ui/basics';
import './hr.css';

/** The designed pages that have no server yet. They run on made-up people, so a production build leaves them out. */
const SampleApp = import.meta.env.DEV ? lazyPage(() => import('./SampleApp'), 'SampleApp') : null;

const allowed = (permission: string, page: ReactNode) => <PermissionOnly permission={permission}>{page}</PermissionOnly>;

/** The HR module, mounted at `/hr/*` by AppRoutes. */
export function HrApp() {
  return (
    <Routes>
      <Route element={<Protected><HrLayout /></Protected>}>
        <Route path="employees" element={<EmployeesPage />} />
        <Route path="employees/new" element={allowed('employee:write', <EmployeeFormPage />)} />
        <Route path="employees/:id" element={<EmployeePage />} />
        <Route path="employees/:id/edit" element={allowed('employee:write', <EmployeeFormPage />)} />
        <Route path="history" element={allowed('employee:write', <HistoryPage />)} />
        <Route path="payroll" element={allowed('payroll:read', <RunsPage />)} />
        <Route path="payroll/runs/:month" element={allowed('payroll:read', <RunPage />)} />
        <Route path="payroll/structures" element={allowed('payroll:read', <StructuresPage />)} />
        <Route path="payroll/components" element={allowed('payroll:read', <ComponentsPage />)} />
        <Route element={allowed('employee:write', <AttendanceSwitch title="Attendance" tabs={null} />)}>
          <Route path="attendance" element={<AttendancePage />} />
          <Route path="attendance/month" element={<AttendanceMonthPage />} />
          <Route path="attendance/selfies" element={allowed('attendance:private', <SelfieCheckPage />)} />
        </Route>
        <Route element={allowed('employee:read', <AttendanceSwitch />)}>
          <Route path="roster" element={<RosterPage />} />
          <Route path="roster/shifts" element={<ShiftsPage />} />
          <Route path="roster/holidays" element={<HolidaysPage />} />
          <Route path="roster/shops" element={<ShopRulesPage />} />
        </Route>
        {!SampleApp && (
          <>
            <Route index element={<Navigate to="/hr/employees" replace />} />
            <Route path="*" element={<PageNotFound to="/hr/employees" label="Open employees" />} />
          </>
        )}
      </Route>
      {SampleApp && <Route path="*" element={<SampleApp />} />}
    </Routes>
  );
}

function PageNotFound({ to, label }: { to: string; label: string }) {
  return <EmptyState icon="search" title="This page does not exist" body="The link may be old or mistyped." action={<ButtonLink to={to}>{label}</ButtonLink>} />;
}
