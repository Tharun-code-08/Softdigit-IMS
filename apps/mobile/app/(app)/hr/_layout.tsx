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
      </Stack>
    </HrGate>
  );
}
