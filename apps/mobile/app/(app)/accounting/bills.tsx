import { StyleSheet } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { InvoiceList } from '@/components/InvoiceList';
import { EmptyState, Screen } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';

/** Accounting › Bills: customer bills (invoices) and what is still owed. */
export default function BillsTab() {
  const allowed = useSectionLinks('accounting', 'receivables').some((l) => l.id === 'invoices');
  return (
    <Screen style={styles.screen}>
      <AppBar title="Bills" subtitle="Customer bills and what is still owed" app="accounting" />
      {allowed ? <InvoiceList inTab /> : <EmptyState icon="lock-closed-outline" message="Customer bills aren’t available to your role in this workspace." />}
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 } });
