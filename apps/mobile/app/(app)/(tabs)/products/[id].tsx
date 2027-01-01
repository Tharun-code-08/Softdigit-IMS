import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { Item, Section, Statuses, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { TopButton } from '@/components/kit/TopButton';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductBarcodes } from '@/components/ProductBarcodes';
import { ProductMovements } from '@/components/ProductMovements';
import { ProductPhotoCard } from '@/components/ProductPhotoCard';
import { refreshBarcodes } from '@/hooks/use-barcodes';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSerialsOn } from '@/hooks/use-serials';
import { resolveProductStock, useProduct, type Product } from '@/hooks/use-products';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { formatCurrency } from '@/lib/format';
import { hasPermission } from '@/lib/permissions';
import { gstText } from '@/lib/product-record';
import { productStatuses, shopStock, shopStockText } from '@/lib/product-stock';
import { useAuthStore } from '@/store/authStore';

/** One product: what it is, what there is of it, its photo, its codes and its latest movements. */
export default function ProductScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canChange = !isReadOnly && hasPermission(user, 'product:write');
  const queryClient = useQueryClient();
  const query = useProduct(id);
  const { listShopId } = useShopScope();

  return (
    <PermissionGate permission="product:read">
      <Stack.Screen options={{ headerRight: canChange && query.data ? () => <TopButton label="Edit" icon="create-outline" onPress={() => router.push(`/products/edit?id=${id}` as Href)} /> : undefined }} />
      <RecordPage
        query={query}
        about="this product"
        head={(product) => ({ title: product.description, statuses: productStatuses(product, listShopId || undefined), who: product.productCode, amount: formatCurrency(product.sellingPrice) })}
        onPull={() => Promise.all([refreshBarcodes(), queryClient.invalidateQueries({ queryKey: ['reports', 'stock-ledger'] })])}
      >
        {(product) => (
          <>
            <ProductPhotoCard product={product} canChange={canChange} />
            <Stock product={product} listShopId={listShopId} />
            <Facts product={product} />
            <ProductBarcodes product={product} canChange={canChange} />
            {hasPermission(user, 'report:view') ? <ProductMovements product={product} /> : null}
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}

/** What there is of it, shop by shop, with the levels of each. */
function Stock({ product, listShopId }: { product: Product; listShopId: string }) {
  const { shops } = useShopScope();
  // Old stock can lie in a shop that this person may not act in any more.
  const { data: all = [] } = useShops();
  const nameOf = (shopId: string) => [...shops, ...all].find((shop) => shop.id === shopId)?.shopName;
  const inShops = shopStock(product);
  const isOneShop = inShops.length === 1 && shops.length < 2;
  const inList = listShopId ? nameOf(listShopId) : undefined;
  return (
    <Section title={inList ? `Stock in ${inList}` : 'Stock'}>
      <Words tone="strong">{`${resolveProductStock(product, listShopId || undefined)} ${product.uom}${!inList && inShops.length > 1 ? ' in all shops' : ''}`}</Words>
      {inShops.map((shop, index) => (
        <Item key={shop.shopId} first={index === 0 && isOneShop}>
          {isOneShop ? null : <DetailField label={nameOf(shop.shopId) ?? 'Another shop'} value={`${shop.stock} ${product.uom}`} />}
          {shopStockText(shop) ? <Words tone="muted">{shopStockText(shop)}</Words> : null}
          {shop.isKept ? null : <Statuses statuses={[{ label: 'Not kept here any more', tone: 'default' }]} />}
        </Item>
      ))}
    </Section>
  );
}

function Facts({ product }: { product: Product }) {
  const company = useCompanyFields('products');
  const hasSerials = useSerialsOn();
  const { category, uom, mrp, purchasePrice, hsnCode, brand, materialGroup, drawingReference, isSerialised, warrantyMonths, customFields } = product;
  return (
    <>
      <Section>
        <DetailField label="Category" value={category} />
        <DetailField label="Unit" value={uom} />
        <DetailField label="MRP" value={mrp === null || mrp === undefined ? '—' : formatCurrency(mrp)} />
        <DetailField label="Purchase price" value={formatCurrency(purchasePrice)} />
        <DetailField label="GST rate" value={gstText(product)} />
        {company.hidden.has('hsnCode') ? null : <DetailField label="HSN code" value={hsnCode || '—'} />}
        {brand ? <DetailField label="Brand" value={brand} /> : null}
        {materialGroup ? <DetailField label="Material group" value={materialGroup} /> : null}
        {drawingReference ? <DetailField label="Drawing reference" value={drawingReference} /> : null}
        {hasSerials ? <DetailField label="Serialised" value={isSerialised ? 'Yes' : 'No'} /> : null}
        {hasSerials && warrantyMonths ? <DetailField label="Warranty (months)" value={warrantyMonths} /> : null}
      </Section>
      <CompanyFieldValues own={company.own} stored={customFields} />
    </>
  );
}
