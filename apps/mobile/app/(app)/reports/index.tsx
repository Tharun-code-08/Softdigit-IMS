import { ScrollView, StyleSheet, View } from 'react-native';
import { Link, type Href } from 'expo-router';
import type { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { IconCircle, ListRow, Muted, Screen, type Tone } from '@/components/ui';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { colors, radius, spacing } from '@/theme';

const REPORTS: {
  href: Href;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
}[] = [
  { href: '/reports/dead-stock', title: 'Dead stock', subtitle: 'Where money is stuck: slow and unsold items', icon: 'hourglass-outline', tone: 'danger' },
  { href: '/reports/reorder', title: 'Reorder', subtitle: 'What to reorder next: low and out of stock', icon: 'refresh-circle-outline', tone: 'warning' },
  { href: '/reports/profitability', title: 'Profitability', subtitle: 'Product margins: what makes money', icon: 'trending-up-outline', tone: 'success' },
  { href: '/reports/movement', title: 'Stock movement', subtitle: 'How inventory is moving: fast movers', icon: 'pulse-outline', tone: 'info' },
];

export default function ReportsScreen() {
  const room = useAskAiRoom();
  return (
    <PermissionGate permission="report:view">
      <Screen>
        <ScrollView contentContainerStyle={{ paddingBottom: room }}>
          <Muted style={styles.intro}>Insights from your stock ledger and sales.</Muted>
          <View style={styles.group}>
            {REPORTS.map((r) => (
              <Link key={r.title} href={r.href} asChild>
                <ListRow left={<IconCircle name={r.icon} tone="default" size={40} />} title={r.title} subtitle={r.subtitle} />
              </Link>
            ))}
          </View>
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  intro: { marginBottom: spacing.md },
  group: { borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
});
