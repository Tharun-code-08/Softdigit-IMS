import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { TopButton } from '@/components/kit/TopButton';
import { OrderThis } from '@/components/OrderThis';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductBarcodes } from '@/components/ProductBarcodes';
import { ProductMovements } from '@/components/ProductMovements';
import { ProductPhotoCard } from '@/components/ProductPhotoCard';
import { ProductStock } from '@/components/ProductStock';
import { refreshBarcodes } from '@/hooks/use-barcodes';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSerialsOn } from '@/hooks/use-serials';
import { useProduct, type Product } from '@/hooks/use-products';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency } from '@/lib/format';
import { hasPermission } from '@/lib/permissions';
import { gstText } from '@/lib/product-record';
import { productStatuses } from '@/lib/product-stock';
import { reportKeys } from '@/lib/query-keys';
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
      <RecordPage
        query={query}
        about="this product"
        record={{ kind: 'product', id }}
        top={canChange ? <TopButton label="Edit" icon="create-outline" onPress={() => router.push(`/products/edit?id=${id}` as Href)} /> : null}
        head={(product) => ({ title: product.description, statuses: productStatuses(product, listShopId || undefined), who: product.productCode, amount: formatCurrency(product.sellingPrice) })}
        onPull={() => Promise.all([refreshBarcodes(), queryClient.invalidateQueries({ queryKey: ['reports', 'stock-ledger'] }), queryClient.invalidateQueries({ queryKey: reportKeys.lowStockOf(id) })])}
      >
        {(product) => (
          <>
            <ProductPhotoCard product={product} canChange={canChange} />
            <ProductStock product={product} />
            <OrderThis product={product} />
            <Facts product={product} />
            <ProductBarcodes product={product} canChange={canChange} />
            {hasPermission(user, 'report:view') ? <ProductMovements product={product} /> : null}
          </>
        )}
      </RecordPage>
    </PermissionGate>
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
