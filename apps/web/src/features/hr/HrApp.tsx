import { Route, Routes } from 'react-router-dom';
import { HrLayout } from './HrLayout';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AttendanceMonthPage } from './pages/AttendanceMonthPage';
import { AttendancePage } from './pages/AttendancePage';
import { DashboardPage } from './pages/DashboardPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { HolidaysPage } from './pages/HolidaysPage';
import { LeaveCalendarPage } from './pages/LeaveCalendarPage';
import { LeaveRequestsPage } from './pages/LeaveRequestsPage';
import { LeaveTypesPage } from './pages/LeaveTypesPage';
import { NewEmployeePage } from './pages/NewEmployeePage';
import { PayComponentsPage } from './pages/PayComponentsPage';
import { PayrollRunPage } from './pages/PayrollRunPage';
import { PayrollRunsPage } from './pages/PayrollRunsPage';
import { PayStructuresPage } from './pages/PayStructuresPage';
import { PermissionPage } from './pages/PermissionPage';
import { RolesPage } from './pages/RolesPage';
import { RosterPage } from './pages/RosterPage';
import { SelfieCheckPage } from './pages/SelfieCheckPage';
import { SettingsPage } from './pages/SettingsPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { ShopRulesPage } from './pages/ShopRulesPage';
import { ButtonLink, EmptyState } from './ui/basics';

/** The HR module, mounted at `/hr/*` by AppRoutes. */
export function HrApp() {
  return (
    <Routes>
      <Route element={<HrLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="employees" element={<EmployeesPage />} />
        <Route path="employees/new" element={<NewEmployeePage />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="attendance/month" element={<AttendanceMonthPage />} />
        <Route path="attendance/selfies" element={<SelfieCheckPage />} />
        <Route path="roster" element={<RosterPage />} />
        <Route path="roster/shifts" element={<ShiftsPage />} />
        <Route path="roster/holidays" element={<HolidaysPage />} />
        <Route path="roster/shops" element={<ShopRulesPage />} />
        <Route path="leave" element={<LeaveRequestsPage />} />
        <Route path="leave/calendar" element={<LeaveCalendarPage />} />
        <Route path="leave/types" element={<LeaveTypesPage />} />
        <Route path="leave/permission" element={<PermissionPage />} />
        <Route path="approvals" element={<ApprovalsPage />} />
        <Route path="payroll" element={<PayrollRunsPage />} />
        <Route path="payroll/runs/:month" element={<PayrollRunPage />} />
        <Route path="payroll/structures" element={<PayStructuresPage />} />
        <Route path="payroll/components" element={<PayComponentsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/roles" element={<RolesPage />} />
        <Route
          path="*"
          element={<EmptyState icon="search" title="This page does not exist" body="The link may be old or mistyped." action={<ButtonLink to="/hr">Open the dashboard</ButtonLink>} />}
        />
      </Route>
    </Routes>
  );
}
