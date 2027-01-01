import { useMemo, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { SearchBar } from '@/components/SearchBar';
import { Badge, Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useCountItem, useCountSerials, useStartStocktake, useStocktake } from '@/hooks/use-stock-count';
import { scanForDocument } from '@/hooks/use-barcodes';
import { addQuantity } from '@/lib/scan-add';
import { getApiErrorMessage } from '@/lib/api-error';
import { parseQuantity } from '@/lib/quantity';
import { hasAnyPermission } from '@/lib/permissions';
import {
  canEditLine,
  clashesFromError,
  clashSummary,
  countingOrder,
  countProgress,
  countTitle,
  inRecount,
  isCountable,
  type StocktakeItem,
} from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';
import { SerialLineButton } from '@/components/SerialLineButton';
import { useSerialsOn } from '@/hooks/use-serials';
import { countSerials } from '@/lib/serials';
import { showToast } from '@/components/Toast';

type ScanStatus = { message: string; tone: 'success' | 'error' | 'info' } | null;

/**
 * Counting a stock count. It is blind: the system quantity and any difference are never shown while counting,
 * so the number typed is what is on the shelf. A line is saved only when its number changes, because each saved
 * quantity takes a new system figure on the server.
 */
export default function StockCountScreen() {
  const params = useLocalSearchParams<{ sessionId: string | string[] }>();
  const id = (Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId) ?? '';
  const query = useStocktake(id);
  const countItem = useCountItem();
  const countSerialsMutation = useCountSerials();
  const start = useStartStocktake();
  const serialsOn = useSerialsOn();
  const [serialDrafts, setSerialDrafts] = useState<Record<string, string[]>>({});
  const stocktake = query.data;
  const user = useAuthStore((s) => s.user);
  // The API needs shop:write or stock_count:write to count; the assigned approver must not count their own approval.
  const canCount = hasAnyPermission(user, 'shop:write', 'stock_count:write') && stocktake?.approvalAssigneeId !== user?.id;
  const [search, setSearch] = useState('');
  // Typed-but-unsaved quantities, by item id.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanStatus, setScanStatus] = useState<ScanStatus>(null);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const items = useMemo(() => stocktake?.items ?? [], [stocktake]);
  const recount = inRecount(items);
  const progress = stocktake ? countProgress(stocktake) : { total: 0, counted: 0, uncounted: 0 };
  // In a recount only the lines sent back are shown: those are the only ones that can change.
  const visible = useMemo(() => countingOrder(recount ? items.filter((i) => i.recountRequired) : items, search), [items, recount, search]);
  const recountLeft = items.filter((i) => i.recountRequired && !i.counted).length;
  const clashes = stocktake?.status === 'DRAFT' ? stocktake.clashes : [];

  /** Starts the count without the products another count is counting. */
  async function leaveOutClashes(): Promise<boolean> {
    try {
      await start.mutateAsync({ id, excludeClashes: true });
      // The products left out are gone from the count: load it again.
      await query.refetch();
      showToast('Those products were left out of this count');
      return true;
    } catch (err) {
      Alert.alert('Could not start', getApiErrorMessage(err, 'Could not start this count.'));
      return false;
    }
  }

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
      const refused = clashesFromError((err as { response?: { data?: unknown } }).response?.data);
      if (refused) {
        // Another count holds some of these products. Nothing was saved; the person decides.
        Alert.alert('Being counted elsewhere', `${getApiErrorMessage(err)}\n\nYou can leave those products out of this count and carry on with the rest.`, [
          { text: 'Not now', style: 'cancel' },
          {
            text: 'Leave them out',
            onPress: () => {
              void (async () => {
                if (!(await leaveOutClashes())) return;
                if (refused.some((c) => c.productId === item.productId)) return;
                await save(item, quantity);
              })();
            },
          },
        ]);
      } else {
        Alert.alert('Not saved', getApiErrorMessage(err, 'Could not save this count.'));
      }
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
    if (item.counted && quantity === item.countedQty) {
      // Nothing changed: saving again would only take a new system figure.
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }
    void save(item, quantity);
  }

  function flash(message: string, tone: 'success' | 'error' | 'info') {
    if (scanTimer.current) clearTimeout(scanTimer.current);
    setScanStatus({ message, tone });
    scanTimer.current = setTimeout(() => setScanStatus(null), 2500);
  }

  /** Each scan adds one to that product's count, or the pieces in a scanned pack. */
  async function onScanned(code: string) {
    try {
      const result = await scanForDocument(code, stocktake?.shopId);
      if (result.kind === 'repeat') return;
      if (result.kind === 'unknown') {
        flash(`Unknown barcode: ${code}`, 'error');
        return;
      }
      if (result.kind === 'refused') {
        flash(result.message, 'error');
        return;
      }
      const item = items.find((i) => i.productId === result.product.id);
      if (!item) {
        flash(`${result.product.productCode} is not part of this count`, 'error');
        return;
      }
      if (stocktake && !canEditLine(stocktake, item)) {
        flash(`${item.productCode} was not sent back for a recount`, 'error');
        return;
      }
      const next = addQuantity(item.counted ? item.countedQty : 0, result.quantity);
      if (await save(item, next)) flash(`✓ ${item.productCode}: ${next}${result.pack ? ` (${result.pack})` : ''}`, 'success');
    } catch (err) {
      flash(getApiErrorMessage(err, 'Could not look up the barcode.'), 'error');
    }
  }

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load this stock count.')} onRetry={() => query.refetch()} />
        ) : !stocktake ? (
          <EmptyState icon="clipboard-outline" message="This stock count was not found." />
        ) : !isCountable(stocktake.status) || !canCount ? (
          <View style={styles.notice}>
            <Muted>
              {!isCountable(stocktake.status)
                ? 'This count has been submitted, so it can no longer be changed here.'
                : stocktake.approvalAssigneeId === user?.id
                  ? 'You approve this count, so you cannot count it.'
                  : 'Counting needs stock permissions.'}
            </Muted>
            <Button label="Open review" onPress={() => router.replace(`/stock-count/${id}/review` as Href)} />
          </View>
        ) : (
          <KeyboardAvoider resetKey={scannerOpen}>
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>{countTitle(stocktake)}</Text>
              <Badge
                label={recount ? `${recountLeft} to recount` : `${progress.counted}/${progress.total} counted`}
                tone={(recount ? recountLeft : progress.uncounted) === 0 ? 'success' : 'warning'}
              />
            </View>
            <Muted>{stocktake.sessionNumber}. Count what is on the shelf: the system quantity stays hidden.</Muted>

            {recount ? (
              <Card style={styles.card}>
                <Subtitle>Recount required</Subtitle>
                {stocktake.rejectionReason ? <Text style={styles.text}>{stocktake.rejectionReason}</Text> : null}
                <Muted>Count again only the products below. The others keep the figures you gave.</Muted>
              </Card>
            ) : null}

            {clashes.length > 0 ? (
              <Card style={styles.card}>
                <Subtitle>Being counted elsewhere</Subtitle>
                <Text style={styles.text}>
                  {`${clashes.length} product${clashes.length === 1 ? ' is' : 's are'} already in another count (${clashSummary(clashes)}). Leave them out to start counting the rest.`}
                </Text>
                <Button label="Leave them out and start" variant="secondary" size="sm" loading={start.isPending} onPress={() => void leaveOutClashes()} />
              </Card>
            ) : null}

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
              initialNumToRender={12}
              windowSize={7}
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
                      <Badge label={item.counted ? `Counted ${item.countedQty}` : item.recountRequired ? 'Recount' : 'Not counted'} tone={item.counted ? 'success' : 'warning'} />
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
                      // Mobile 3.4: a serial-numbered product names the serials missing or found. The API
                      // returns its system quantity once the line is counted, so the units to name are known.
                      const need = serialsOn && item.isSerialised && item.counted ? countSerials(item.expectedQty, item.countedQty) : null;
                      if (!need) return null;
                      const value = serialDrafts[item.id] ?? item.serialNumbers;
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
  notice: { gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.xs },
  title: { flex: 1, fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  card: { gap: spacing.sm, marginTop: spacing.sm },
  text: { color: colors.text, fontSize: typography.size.base, lineHeight: 20 },
  list: { flex: 1, marginTop: spacing.sm },
  rowHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowText: { flex: 1 },
  code: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  entry: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  qty: { flex: 1 },
  footer: { paddingVertical: spacing.sm },
});
