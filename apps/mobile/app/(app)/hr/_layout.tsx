import { Stack } from 'expo-router';
import { sectionRootOptions } from '@/components/HeaderButtons';
import { HrGate } from '@/components/hr/HrGate';
import { useAppShell } from '@/hooks/use-apps';
import { useCompanyClock } from '@/hooks/use-company-clock';
import { colors } from '@/theme';

export const unstable_settings = { initialRouteName: 'index' };

/** HR on the phone: for the Owner and HR what they do at /hr on the website, as far as it is built. */
export default function HrLayout() {
  useAppShell('hr');
  const zone = useCompanyClock();
  return (
    <HrGate>
      <Stack key={zone} screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="approvals" options={{ ...sectionRootOptions, title: 'Approvals' }} />
        {/* Attendance. */}
        <Stack.Screen name="attendance" options={{ ...sectionRootOptions, title: 'Attendance' }} />
        <Stack.Screen name="attendance-month" options={{ ...sectionRootOptions, title: 'Attendance by month' }} />
        <Stack.Screen name="attendance-selfies" options={{ ...sectionRootOptions, title: 'Selfie check' }} />
        {/* The roster. */}
        <Stack.Screen name="roster" options={{ ...sectionRootOptions, title: 'Roster' }} />
        <Stack.Screen name="roster-shifts" options={{ ...sectionRootOptions, title: 'Shifts' }} />
        <Stack.Screen name="roster-holidays" options={{ ...sectionRootOptions, title: 'Holidays' }} />
        <Stack.Screen name="roster-shops" options={{ ...sectionRootOptions, title: 'Shops and check-in rules' }} />
        {/* This one puts the name of the report in place of the title. */}
        <Stack.Screen name="reports" options={{ ...sectionRootOptions, title: 'Reports' }} />
        <Stack.Screen name="history" options={{ ...sectionRootOptions, title: 'Change history' }} />
        <Stack.Screen name="setup" options={{ ...sectionRootOptions, title: 'Setup list' }} />
        {/* These put the name of the person in place of the title. */}
        <Stack.Screen name="day" options={{ ...sectionRootOptions, title: 'One day' }} />
        <Stack.Screen name="leave-request" options={{ ...sectionRootOptions, title: 'Leave' }} />
        <Stack.Screen name="permission-request" options={{ ...sectionRootOptions, title: 'Permission' }} />

        {/* Staff records. */}
        <Stack.Screen name="employees" options={{ ...sectionRootOptions, title: 'Employees' }} />
        <Stack.Screen name="employee" options={{ ...sectionRootOptions, title: 'Employee' }} />
        <Stack.Screen name="employee-form" options={{ ...sectionRootOptions, title: 'Employee' }} />
        <Stack.Screen name="employee-job" options={{ ...sectionRootOptions, title: 'Job history' }} />
        <Stack.Screen name="employee-leave" options={{ ...sectionRootOptions, title: 'Leave' }} />
        <Stack.Screen name="employee-login" options={{ ...sectionRootOptions, title: 'Login and phones' }} />
        <Stack.Screen name="employee-documents" options={{ ...sectionRootOptions, title: 'Documents' }} />
        <Stack.Screen name="employee-import" options={{ ...sectionRootOptions, title: 'Import employees' }} />

        {/* Settings. */}
        <Stack.Screen name="company-settings" options={{ ...sectionRootOptions, title: 'Settings' }} />
        <Stack.Screen name="departments" options={{ ...sectionRootOptions, title: 'Departments' }} />
        <Stack.Screen name="roles" options={{ ...sectionRootOptions, title: 'Roles' }} />

        {/* Leave and permission. */}
        <Stack.Screen name="leave-requests" options={{ ...sectionRootOptions, title: 'Leave requests' }} />
        <Stack.Screen name="leave-record" options={{ ...sectionRootOptions, title: 'Record leave' }} />
        <Stack.Screen name="leave-calendar" options={{ ...sectionRootOptions, title: 'Leave calendar' }} />
        <Stack.Screen name="leave-away" options={{ ...sectionRootOptions, title: 'Who is away' }} />
        <Stack.Screen name="leave-balances" options={{ ...sectionRootOptions, title: 'Leave balances' }} />
        <Stack.Screen name="leave-person" options={{ ...sectionRootOptions, title: 'Leave' }} />
        <Stack.Screen name="permission" options={{ ...sectionRootOptions, title: 'Permission' }} />
        <Stack.Screen name="permission-record" options={{ ...sectionRootOptions, title: 'Record permission' }} />
        <Stack.Screen name="leave-types" options={{ ...sectionRootOptions, title: 'Leave types' }} />
        <Stack.Screen name="leave-type-new" options={{ ...sectionRootOptions, title: 'Add leave type' }} />
        <Stack.Screen name="leave-type-rules" options={{ ...sectionRootOptions, title: 'Change the rules' }} />
        <Stack.Screen name="leave-year-end" options={{ ...sectionRootOptions, title: 'Leave year end' }} />
        <Stack.Screen name="leave-import" options={{ ...sectionRootOptions, title: 'Import opening balances' }} />
        <Stack.Screen name="leave-settings" options={{ ...sectionRootOptions, title: 'Leave settings' }} />
        {/* Payroll: the runs. */}
        <Stack.Screen name="payroll" options={{ ...sectionRootOptions, title: 'Payroll' }} />
        <Stack.Screen name="payroll-run" options={{ ...sectionRootOptions, title: 'Payroll run' }} />
        <Stack.Screen name="payslip" options={{ ...sectionRootOptions, title: 'Payslip' }} />
        <Stack.Screen name="payroll-leaver" options={{ ...sectionRootOptions, title: 'Leaver run' }} />
        <Stack.Screen name="payroll-extra" options={{ ...sectionRootOptions, title: 'Extra run' }} />
        <Stack.Screen name="payroll-trial" options={{ ...sectionRootOptions, title: 'Try a month' }} />
        {/* Payroll: the pay of people. */}
        <Stack.Screen name="employee-salary" options={{ ...sectionRootOptions, title: 'Salary' }} />
        <Stack.Screen name="employee-payslips" options={{ ...sectionRootOptions, title: 'Payslips' }} />
        <Stack.Screen name="employee-bank" options={{ ...sectionRootOptions, title: 'Bank and pay' }} />
        <Stack.Screen name="pay-structures" options={{ ...sectionRootOptions, title: 'Pay structures' }} />
        <Stack.Screen name="pay-changes" options={{ ...sectionRootOptions, title: 'Waiting for you' }} />
        <Stack.Screen name="pay-covers" options={{ ...sectionRootOptions, title: 'PF, ESI and tax' }} />
        <Stack.Screen name="pay-advances" options={{ ...sectionRootOptions, title: 'Advances' }} />
        {/* This one puts the name of the person in place of the title. */}
        <Stack.Screen name="pay-advance" options={{ ...sectionRootOptions, title: 'Advance' }} />
        <Stack.Screen name="pay-advance-give" options={{ ...sectionRootOptions, title: 'Give an advance' }} />

        {/* Payroll: the setup, the dues and the reports. */}
        <Stack.Screen name="pay-dues" options={{ ...sectionRootOptions, title: 'Registers and dues' }} />
        <Stack.Screen name="pay-due" options={{ ...sectionRootOptions, title: 'What is due' }} />
        {/* This one puts the name of the report in place of the title. */}
        <Stack.Screen name="pay-report" options={{ ...sectionRootOptions, title: 'Reports about pay' }} />
        {/* "Components" in a company without the new payroll: the page puts it there. */}
        <Stack.Screen name="pay-parts" options={{ ...sectionRootOptions, title: 'Pay parts' }} />
        <Stack.Screen name="pay-setup" options={{ ...sectionRootOptions, title: 'Pay setup' }} />
        <Stack.Screen name="pay-opening" options={{ ...sectionRootOptions, title: 'Opening totals' }} />
        <Stack.Screen name="pay-opening-import" options={{ ...sectionRootOptions, title: 'Import opening totals' }} />

        {/* Month close and the privacy notice. */}
        <Stack.Screen name="month-close" options={{ ...sectionRootOptions, title: 'Month close' }} />
        <Stack.Screen name="privacy-notice" options={{ ...sectionRootOptions, title: 'Privacy notice' }} />
        <Stack.Screen name="privacy-notice-edit" options={{ ...sectionRootOptions, title: 'Draft of the notice' }} />
      </Stack>
    </HrGate>
  );
}
