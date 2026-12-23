import { useEffect, useRef } from 'react';
import { Outlet, Route, Routes } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useHr } from './api/hooks';
import { resetSample, SAMPLES, type SampleName } from './api/sample-server';
import { HrLayout } from './HrLayout';
import { MeContext } from './me';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AttendanceMonthPage } from './pages/AttendanceMonthPage';
import { AttendancePage } from './pages/AttendancePage';
import { DashboardPage } from './pages/DashboardPage';
import { HolidaysPage } from './pages/HolidaysPage';
import { LeaveCalendarPage } from './pages/LeaveCalendarPage';
import { LeaveRequestsPage } from './pages/LeaveRequestsPage';
import { LeaveTypesPage } from './pages/LeaveTypesPage';
import { PermissionPage } from './pages/PermissionPage';
import { RolesPage } from './pages/RolesPage';
import { RosterPage } from './pages/RosterPage';
import { SelfieCheckPage } from './pages/SelfieCheckPage';
import { SettingsPage } from './pages/SettingsPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { ShopRulesPage } from './pages/ShopRulesPage';
import { ButtonLink, EmptyState } from './ui/basics';
import { Loaded } from './ui/page';
import { useParam } from './ui/use-param';

/**
 * The designed pages the server has nothing for yet, on made-up people. Development only: `HrApp` never loads this
 * file in a production build. When a part gets its server, its page moves to `HrApp` and calls the API.
 */
export function SampleApp() {
  return (
    <Routes>
      <Route element={<SampleFrame />}>
        <Route index element={<DashboardPage />} />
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

/** `?sample=no-requests` and friends start the sample server from one of the drawn situations. */
function useSampleParam() {
  const [name] = useParam('sample');
  const queryClient = useQueryClient();
  const applied = useRef('');
  if (name !== applied.current && (SAMPLES as readonly string[]).includes(name)) {
    applied.current = name;
    resetSample(name as SampleName);
  }
  useEffect(() => { if (name) void queryClient.invalidateQueries({ queryKey: ['hr'] }); }, [name, queryClient]);
}

function SampleFrame() {
  useSampleParam();
  const me = useHr('me');
  const requests = useHr('requests');
  const waiting = requests.data?.filter((request) => request.status === 'waiting').length ?? 0;
  return (
    <HrLayout sample={{ company: me.data?.company ?? '', name: me.data?.name ?? '', waiting }}>
      <Loaded query={me}>{(user) => <MeContext.Provider value={user}><Outlet /></MeContext.Provider>}</Loaded>
    </HrLayout>
  );
}
