import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { Button, ListRow, Muted, Subtitle } from '@/components/ui';
import { useOpenOrders } from '@/hooks/use-open-orders';
import { formatDate, humanizeCode } from '@/lib/format';
import { asOf } from '@/lib/work-copy';
import { colors, radius, spacing } from '@/theme';

/** Choosing the purchase order goods have arrived against: all open ones of the shop, with search. */
export function OrderToReceiveSheet({ visible, shopId, onPick, onClose }: { visible: boolean; shopId: string; onPick: (id: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const list = useOpenOrders(shopId, search.trim(), visible);
  return (
    <AppModal visible={visible} animationType="slide" transparent statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.base }]} accessibilityViewIsModal>
        <Subtitle>Receive against an order</Subtitle>
        <SearchBar placeholder="Order number or supplier" onSearch={setSearch} />
        {list.savedAt === null ? null : <Muted>{`No signal. Open orders as of ${asOf(list.savedAt)}.`}</Muted>}
        <View style={styles.list}>
          <PagedList
            list={list}
            failedMessage="Could not load purchase orders."
            empty={{ message: search.trim() ? 'No open order matches.' : 'No open purchase orders for this shop.', icon: 'document-text-outline' }}
            renderItem={(order) => (
              <ListRow
                title={`${order.poNumber} · ${order.supplier}`}
                subtitle={`${formatDate(order.poDate)} · ${humanizeCode(order.lifecycleStatus)}`}
                onPress={() => {
                  onPick(order.id);
                  onClose();
                }}
              />
            )}
          />
        </View>
        <Button label="Cancel" variant="secondary" onPress={onClose} />
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: { height: '75%', backgroundColor: colors.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.base, gap: spacing.sm },
  list: { flex: 1 },
});
