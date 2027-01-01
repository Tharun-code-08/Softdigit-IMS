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
        <Stack.Screen name="history" options={{ ...sectionRootOptions, title: 'Change history' }} />
        <Stack.Screen name="setup" options={{ ...sectionRootOptions, title: 'Setup list' }} />
        {/* These put the name of the person in place of the title. */}
        <Stack.Screen name="day" options={{ ...sectionRootOptions, title: 'One day' }} />
        <Stack.Screen name="leave-request" options={{ ...sectionRootOptions, title: 'Leave' }} />
        <Stack.Screen name="permission-request" options={{ ...sectionRootOptions, title: 'Permission' }} />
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
        {/* Month close and the privacy notice. */}
        <Stack.Screen name="month-close" options={{ ...sectionRootOptions, title: 'Month close' }} />
        <Stack.Screen name="privacy-notice" options={{ ...sectionRootOptions, title: 'Privacy notice' }} />
        <Stack.Screen name="privacy-notice-edit" options={{ ...sectionRootOptions, title: 'Draft of the notice' }} />
      </Stack>
    </HrGate>
  );
}
