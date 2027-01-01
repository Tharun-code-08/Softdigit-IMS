import { ScrollView, RefreshControl, View, StyleSheet } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { useProduct, resolveProductStock, type Product } from '@/hooks/use-products';
import { useProductBarcodes } from '@/hooks/use-barcodes';
import { useStockLedger } from '@/hooks/use-stock-ledger';
import { useShops } from '@/hooks/use-shops';
import { ProductImage } from '@/components/ProductImage';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { hasPermission } from '@/lib/permissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { Badge, Button, Card, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { formatCurrency, formatDate, humanizeCode } from '@/lib/format';
import { DetailField } from '@/components/DetailField';
import { spacing } from '@/theme';

/** The product's GST, and the rate its documents use when its HSN code sets another. */
function gstText(product: Product): string {
  if (product.taxPreference === 'NON_TAXABLE') return 'Not taxable';
  const own = product.gstRate ?? 0;
  const used = product.effectiveGstRate;
  return used !== undefined && used !== own ? `${used}% (from the HSN code; the product says ${own}%)` : `${own}%`;
}

export default function ProductDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const query = useProduct(id ?? '');
  const barcodesQuery = useProductBarcodes(id ?? '');
  const barcodes = barcodesQuery.data ?? [];
  const shopsQuery = useShops();
  const canViewReports = hasPermission(user, 'report:view');
  const ledgerQuery = useStockLedger({ productId: canViewReports ? id : undefined });

  const product = query.data;
  const stock = product ? resolveProductStock(product, shopId || undefined) : 0;
  const shopNames = new Map((shopsQuery.data ?? []).map((s) => [s.id, s.shopName]));
  // Ledger arrives oldest-first; show the latest few movements.
  const movements = (ledgerQuery.data ?? []).slice(-10).reverse();
  const stockBreakdown = Object.entries(product?.stockByShop ?? {});

  return (
    <PermissionGate permission="product:read">
      <Screen>
        <ScrollView
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />}
        >
          {query.isError ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load product.')} onRetry={() => query.refetch()} />
          ) : query.isLoading || !product ? (
            <DetailSkeleton />
          ) : (
            <>
              <View style={styles.hero}>
                <ProductImage
                  uri={product.imageUrl ?? product.thumbnailUrl}
                  category={product.category}
                  size={96}
                  radius={12}
                />
                <View style={styles.heroText}>
                  <Title>{product.productCode}</Title>
                  <Muted>{product.description}</Muted>
                </View>
              </View>
              <Card>
                <View style={styles.stockRow}>
                  <Subtitle>Stock</Subtitle>
                  <Badge label={`${stock} ${product.uom}`} tone={stock < 1 ? 'warning' : 'success'} />
                </View>
                <DetailField label="Category" value={product.category} />
                <DetailField label="Unit" value={product.uom} />
                <DetailField label="Selling price" value={formatCurrency(product.sellingPrice)} />
                <DetailField label="Purchase price" value={formatCurrency(product.purchasePrice)} />
                <DetailField label="GST rate" value={gstText(product)} />
                <DetailField label="HSN code" value={product.hsnCode || '—'} />
              </Card>
              {stockBreakdown.length > 0 ? (
                <Card>
                  <Subtitle>Stock by warehouse</Subtitle>
                  {stockBreakdown.map(([sid, qty]) => (
                    <View key={sid} style={styles.stockRow}>
                      <Muted>{shopNames.get(sid) ?? `${sid.slice(0, 8)}…`}</Muted>
                      <Badge label={`${qty} ${product.uom}`} tone={qty < 1 ? 'warning' : 'success'} />
                    </View>
                  ))}
                </Card>
              ) : null}
              <Card>
                <Subtitle>Barcodes</Subtitle>
                {barcodes.length === 0 ? (
                  <Muted>
                    {barcodesQuery.isLoading
                      ? 'Loading…'
                      : 'No barcodes registered. Scans match the product code as a fallback.'}
                  </Muted>
                ) : (
                  barcodes.map((b) => (
                    <View key={b.id} style={styles.barcodeRow}>
                      <Muted>{b.barcode}</Muted>
                      <View style={styles.barcodeBadges}>
                        <Badge label={b.barcodeType} />
                        {b.isPrimary ? <Badge label="PRIMARY" tone="primary" /> : null}
                        {b.supplier ? <Badge label={b.supplier.supplierName} tone="info" /> : null}
                      </View>
                    </View>
                  ))
                )}
                {hasPermission(user, 'product:write') ? (
                  <Button
                    label="Manage barcodes"
                    variant="secondary"
                    // Cast: typed routes regenerate on the next `expo start`.
                    onPress={() => router.push('/barcode-management' as Href)}
                  />
                ) : null}
              </Card>
              {product.plants && product.plants.length > 0 ? (
                <Card>
                  <Subtitle>Low-stock levels by shop</Subtitle>
                  {product.plants.map((p, i) => (
                    <Muted key={i}>
                      {shopNames.get(p.shopId) ?? `Shop ${p.shopId.slice(0, 8)}…`} · min {p.minStockLevel}
                    </Muted>
                  ))}
                </Card>
              ) : null}
              {canViewReports ? (
                <Card>
                  <Subtitle>Recent movements</Subtitle>
                  {movements.length === 0 ? (
                    <Muted>
                      {ledgerQuery.isLoading ? 'Loading…' : 'No movements in the report window.'}
                    </Muted>
                  ) : (
                    movements.map((m) => (
                      <View key={m.id} style={styles.movementRow}>
                        <View style={styles.movementMain}>
                          <Muted>{`${formatDate(m.transactionDate)} · ${humanizeCode(m.transactionType)}`}</Muted>
                          {m.referenceNumber ? <Muted>{m.referenceNumber}</Muted> : null}
                        </View>
                        <Badge
                          label={m.inQty > 0 ? `+${m.inQty}` : `-${m.outQty}`}
                          tone={m.inQty > 0 ? 'success' : 'danger'}
                        />
                        <Muted>{`Balance ${m.balanceQty}`}</Muted>
                      </View>
                    ))
                  )}
                </Card>
              ) : null}
            </>
          )}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
  heroText: { flex: 1 },
  stockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  movementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  movementMain: { flex: 1 },
  barcodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  barcodeBadges: { flexDirection: 'row', gap: spacing.xs },
});
