import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { InvoiceList } from '@/components/InvoiceList';
import { EmptyState, IconButton, Screen } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Accounting › Bills: customer bills (invoices) and what is still owed. */
export default function BillsTab() {
  const allowed = useSectionLinks('accounting', 'receivables').some((l) => l.id === 'invoices');
  const user = useAuthStore((s) => s.user);
  const canCreate = allowed && canMakeBills(user);
  return (
    <Screen style={styles.screen}>
      <AppBar
        title="Bills"
        subtitle="Customer bills and what is still owed"
        app="accounting"
        actions={canCreate ? <IconButton icon="add" accessibilityLabel="New invoice" onPress={() => router.push('/invoices/new' as Href)} /> : null}
      />
      {allowed ? <InvoiceList inTab /> : <EmptyState icon="lock-closed-outline" message="Customer bills aren’t available to your role in this workspace." />}
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 } });
