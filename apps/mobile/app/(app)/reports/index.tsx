import { ScrollView } from 'react-native';
import { router, type Href } from 'expo-router';
import type { Ionicons } from '@expo/vector-icons';
import { ListGroup } from '@/components/ListGroup';
import { PermissionGate } from '@/components/PermissionGate';
import { IconCircle, ListRow, Muted, Screen } from '@/components/ui';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { useSeesDashboard } from '@/hooks/use-dashboard';
import { usePlanHas } from '@/hooks/use-plan';
import { useShopScope } from '@/hooks/use-shop-scope';
import { spacing } from '@/theme';

type Report = { href: string; title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap; /** Only with the plan that has it, and only where there are several shops. */ comparesShops?: true; /** Made of the figures of Home (`useSeesDashboard`). */ ofHome?: true };

const GROUPS: readonly { title: string; reports: readonly Report[] }[] = [
  {
    title: 'Sales',
    reports: [
      { href: '/reports/sales', title: 'Sales', subtitle: 'What was sold, returned and ordered in any days', icon: 'receipt-outline', ofHome: true },
      { href: '/reports/shops', title: 'Compare shops', subtitle: 'What each shop has sold', icon: 'storefront-outline', comparesShops: true },
      { href: '/reports/profitability', title: 'Profitability', subtitle: 'Product margins: what makes money', icon: 'trending-up-outline' },
    ],
  },
  {
    title: 'Stock',
    reports: [
      { href: '/reports/overview', title: 'Stock at a glance', subtitle: 'Products by category, and receipts and issues by month', icon: 'pie-chart-outline', ofHome: true },
      { href: '/low-stock', title: 'Low stock', subtitle: 'What is at or below its minimum', icon: 'trending-down-outline' },
      { href: '/reports/stock-ageing', title: 'Stock ageing', subtitle: 'How long goods have been lying there', icon: 'time-outline' },
      { href: '/reports/dead-stock', title: 'Dead stock', subtitle: 'Where money is stuck: slow and unsold items', icon: 'hourglass-outline' },
      { href: '/reports/reorder', title: 'Reorder', subtitle: 'What to reorder next: low and out of stock', icon: 'refresh-circle-outline' },
      { href: '/reports/movement', title: 'Stock movement', subtitle: 'How inventory is moving: fast movers', icon: 'pulse-outline' },
    ],
  },
];

/** What is made from the books stands in Accounting. */
export default function ReportsScreen() {
  const room = useAskAiRoom();
  const { shops } = useShopScope();
  const hasFigures = useSeesDashboard();
  const canCompare = usePlanHas('enterprise_reports') && shops.length > 1;
  return (
    <PermissionGate permission="report:view">
      <Screen>
        <ScrollView contentContainerStyle={{ paddingBottom: room }}>
          <Muted style={{ marginBottom: spacing.md }}>Insights from your stock ledger and sales.</Muted>
          {GROUPS.map(({ title: group, reports }) => (
            <ListGroup key={group} title={group}>
              {reports.filter(({ comparesShops, ofHome }) => (!comparesShops || canCompare) && (!ofHome || hasFigures)).map(({ href, title, subtitle, icon }) => (
                <ListRow key={href} left={<IconCircle name={icon} tone="default" size={40} />} title={title} subtitle={subtitle} onPress={() => router.push(href as Href)} />
              ))}
            </ListGroup>
          ))}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}
