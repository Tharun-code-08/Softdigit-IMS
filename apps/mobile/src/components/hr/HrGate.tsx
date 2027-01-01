import type { ReactElement } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { ErrorState } from '@/components/ErrorState';
import { HrAppLockNeeded } from '@/components/hr/HrAppLockNeeded';
import { HrDoorScreen } from '@/components/hr/HrDoorScreen';
import { Screen, colors } from '@/components/ui';
import { useHrOpen } from '@/hooks/use-hr-access';
import { getApiErrorMessage } from '@/lib/api-error';
import { spacing } from '@/theme';

/**
 * Stands in front of every HR page. First the lock of this app has to be on, then the server has to say that HR is open
 * for this sign-in (useHrOpen); until then no page is built. Any HR request that is refused because the door is closed
 * brings the person back here (api/client, lib/hr/hr-door).
 */
export function HrGate({ children }: { children: ReactElement }) {
  const { open, lockOn, closed, access } = useHrOpen();

  if (open) return children;
  if (!lockOn) return <HrAppLockNeeded />;
  if (closed) return <HrDoorScreen state={closed} checking={access.isFetching} onCheckAgain={() => void access.refetch()} />;
  return (
    <Screen style={styles.screen}>
      <AppBar title="HR" app="hr" />
      {access.isError && !access.isFetching ? (
        <ErrorState message={getApiErrorMessage(access.error, 'Could not open HR.')} onRetry={() => void access.refetch()} />
      ) : (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  loading: { paddingVertical: spacing['3xl'], alignItems: 'center' },
});
