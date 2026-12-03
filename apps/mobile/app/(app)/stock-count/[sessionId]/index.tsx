import { useMemo, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { SearchBar } from '@/components/SearchBar';
import { Badge, Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { countProgress, isCountable, useCountItem, useCountSerials, useStocktake, type StocktakeItem } from '@/hooks/use-stock-count';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { getApiErrorMessage } from '@/lib/api-error';
import { parseQuantity } from '@/lib/quantity';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { countSerials } from '@/lib/serials';

type ScanStatus = { message: string; tone: 'success' | 'error' | 'info' } | null;

export default function StockCountScreen() {
  const params = useLocalSearchParams<{ sessionId: string | string[] }>();
  const id = (Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId) ?? '';
  const query = useStocktake(id);
  const countItem = useCountItem();
  const countSerialsMutation = useCountSerials();
  const serialsOn = useSerialsOn();
  const [serialDrafts, setSerialDrafts] = useState<Record<string, string[]>>({});
  const stocktake = query.data;
  const user = useAuthStore((s) => s.user);
  // The API needs shop:write to count; the assigned approver must not count their own approval.
  const canCount = hasPermission(user, 'shop:write') && stocktake?.approvalAssigneeId !== user?.id;
  const [search, setSearch] = useState('');
  // Typed-but-unsaved quantities, by item id.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanStatus, setScanStatus] = useState<ScanStatus>(null);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const items = useMemo(() => stocktake?.items ?? [], [stocktake]);
  const progress = countProgress(items);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = term
      ? items.filter((i) => i.productCode.toLowerCase().includes(term) || i.description.toLowerCase().includes(term))
      : items;
    // Uncounted first, so what is left to do stays at the top.
    return [...rows].sort((a, b) => Number(a.counted) - Number(b.counted) || a.productCode.localeCompare(b.productCode));
  }, [items, search]);

  async function save(item: StocktakeItem, quantity: number): Promise<boolean> {
    setSavingId(item.id);
    try {
      await countItem.mutateAsync({ stocktakeId: id, itemId: item.id, countedQty: quantity });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return true;
    } catch (err) {
      Alert.alert('Not saved', getApiErrorMessage(err, 'Could not save this count.'));
      return false;
    } finally {
      setSavingId(null);
    }
  }

  function onSaveTyped(item: StocktakeItem) {
    const text = drafts[item.id];
    const quantity = parseQuantity(text ?? '');
    if (!(quantity >= 0)) {
      Alert.alert('Check quantity', 'Enter the quantity you counted (0 if there is none).');
      return;
    }
    void save(item, quantity);
  }

  function flash(message: string, tone: 'success' | 'error' | 'info') {
    if (scanTimer.current) clearTimeout(scanTimer.current);
    setScanStatus({ message, tone });
    scanTimer.current = setTimeout(() => setScanStatus(null), 2500);
  }

  /** Each scan adds one to that product's count. */
  async function onScanned(code: string) {
    try {
      const result = await lookupBarcode(code, stocktake?.shopId);
      if (result.duplicate) return;
      if (!result.found) {
        flash(`Unknown barcode: ${code}`, 'error');
        return;
      }
      const item = items.find((i) => i.productId === result.product.id);
      if (!item) {
        flash(`${result.product.productCode} is not part of this count`, 'error');
        return;
      }
      const next = (item.counted ? item.countedQty : 0) + 1;
      if (await save(item, next)) flash(`✓ ${item.productCode}: ${next}`, 'success');
    } catch (err) {
      flash(getApiErrorMessage(err, 'Could not look up the barcode.'), 'error');
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load this stock count." onRetry={() => query.refetch()} />
        ) : !stocktake ? (
          <EmptyState icon="clipboard-outline" message="This stock count was not found." />
        ) : !isCountable(stocktake.status) || !canCount ? (
          <View>
            <Muted>
              {!isCountable(stocktake.status)
                ? 'This count has been submitted and can no longer be edited.'
                : stocktake.approvalAssigneeId === user?.id
                  ? 'You approve this count, so you cannot count it.'
                  : 'Counting needs stock permissions.'}
            </Muted>
            <Button label="Open review" onPress={() => router.replace(`/stock-count/${id}/review` as Href)} />
          </View>
        ) : (
          <KeyboardAvoider resetKey={scannerOpen}>
            <View style={styles.header}>
              <Text style={styles.title}>{stocktake.sessionNumber}</Text>
              <Badge
                label={`${progress.counted}/${progress.total} counted`}
                tone={progress.uncounted === 0 ? 'success' : 'warning'}
              />
            </View>
            <SearchBar placeholder="Find a product in this count…" onSearch={setSearch} />
            <Button
              label="Scan barcode"
              variant="secondary"
              onPress={() => {
                setScanStatus(null);
                setScannerOpen(true);
              }}
            />
            <FlatList
              style={styles.list}
              data={visible}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
              ListEmptyComponent={<EmptyState message={search.trim() ? 'No product in this count matches.' : 'This count has no products.'} />}
              renderItem={({ item }) => {
                const draft = drafts[item.id];
                const dirty = draft !== undefined;
                return (
                  <Card>
                    <View style={styles.rowHeader}>
                      <View style={styles.rowText}>
                        <Text style={styles.code}>{item.productCode}</Text>
                        <Muted>{item.description}</Muted>
                      </View>
                      <Badge label={item.counted ? `Counted ${item.countedQty}` : 'Not counted'} tone={item.counted ? 'success' : 'warning'} />
                    </View>
                    <View style={styles.entry}>
                      <View style={styles.qty}>
                        <Input
                          keyboardType="decimal-pad"
                          placeholder="Quantity"
                          value={dirty ? draft : item.counted ? String(item.countedQty) : ''}
                          onChangeText={(text) => setDrafts((prev) => ({ ...prev, [item.id]: text }))}
                          accessibilityLabel={`Counted quantity for ${item.productCode}`}
                        />
                      </View>
                      <Button
                        label="Save"
                        size="sm"
                        variant={dirty ? 'primary' : 'secondary'}
                        loading={savingId === item.id}
                        onPress={() => onSaveTyped(item)}
                      />
                    </View>
                    {(() => {
                      // Mobile 3.4: a serial-numbered product names the serials missing or found.
                      const need = serialsOn && item.isSerialised && item.counted ? countSerials(item.expectedQty, item.countedQty) : null;
                      if (!need || !stocktake) return null;
                      const value = serialDrafts[item.id] ?? item.serialNumbers ?? [];
                      const changed = serialDrafts[item.id] !== undefined;
                      return (
                        <>
                          <Muted>{need.mode === 'out' ? `Short by ${need.quantity}: which serials are missing?` : `Over by ${need.quantity}: which serials were found?`}</Muted>
                          <SerialLineButton
                            label={item.productCode}
                            quantity={need.quantity}
                            mode={need.mode}
                            productId={item.productId}
                            shopId={stocktake.shopId}
                            value={value}
                            onChange={(serials) => setSerialDrafts((prev) => ({ ...prev, [item.id]: serials }))}
                          />
                          {changed ? (
                            <Button
                              label="Save serials"
                              size="sm"
                              loading={countSerialsMutation.isPending}
                              onPress={async () => {
                                try {
                                  await countSerialsMutation.mutateAsync({ stocktakeId: id, itemId: item.id, serialNumbers: value });
                                  setSerialDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[item.id];
                                    return next;
                                  });
                                } catch (err) {
                                  Alert.alert('Not saved', getApiErrorMessage(err, 'Could not save the serials.'));
                                }
                              }}
                            />
                          ) : null}
                        </>
                      );
                    })()}
                  </Card>
                );
              }}
            />
            <View style={styles.footer}>
              <Button label="Review and submit" onPress={() => router.push(`/stock-count/${id}/review` as Href)} />
            </View>
          </KeyboardAvoider>
        )}

        <BarcodeScanner
          visible={scannerOpen}
          continuous
          title="Scan items to count"
          statusMessage={scanStatus?.message}
          statusTone={scanStatus?.tone}
          onClose={() => setScannerOpen(false)}
          onScanned={async (code) => {
            await onScanned(code);
            return false;
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  list: { flex: 1, marginTop: spacing.sm },
  rowHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowText: { flex: 1 },
  code: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  entry: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  qty: { flex: 1 },
  footer: { paddingVertical: spacing.sm },
});
