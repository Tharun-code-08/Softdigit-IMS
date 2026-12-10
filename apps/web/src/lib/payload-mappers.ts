import type { CreatePurchaseOrderPayload } from '@/hooks/use-purchase-orders';
import type { Shop } from '@/hooks/use-shops';
import { encodePoFormRemarks, type PoLogisticsForm } from '@/lib/po-form-document';
import type { CreateProductPayload, TaxPreference, UpdateProductPayload } from '@/hooks/use-products';
import type { CreateUserPayload, UpdateUserPayload } from '@/hooks/use-users';
import { normalizeUom } from '@/components/products/uom';

function devAssert(condition: unknown, message: string): asserts condition {
  if (import.meta.env.DEV && !condition) {
    throw new Error(message);
  }
}

type PoFormItem = {
  productId?: string;
  rfqItemId?: string;
  lineDescription?: string;
  lineCategory?: string;
  orderQty: number;
  rate: number;
  uom?: string;
  taxPercent?: number | string;
};

// Omit the loose `items` from PoLogisticsForm so the richer PoFormItem[] wins
// instead of being intersected down to the logistics doc's narrow item shape.
type PoFormValues = Omit<PoLogisticsForm, 'items'> & {
  poDate: string;
  supplier: string;
  useManualPoNumber?: boolean;
  poNumberManual?: string;
  items: PoFormItem[];
  /** MRP pricing: the line rates include GST (kept on the PO). */
  pricesIncludeTax?: boolean;
};

export function mapPoFormToCreatePayload(args: {
  values: PoFormValues;
  resolvedShopId: string;
  shop?: Shop | null;
  sourceType: 'DIRECT' | 'RFQ' | 'CONTRACT' | 'ONE_TIME';
  sourceContractId?: string;
  sourceRfqId?: string;
}): CreatePurchaseOrderPayload {
  const { values, resolvedShopId, shop, sourceType, sourceContractId, sourceRfqId } = args;
  devAssert(Boolean(resolvedShopId), 'Purchase order requires a shop');
  devAssert(values.items.length > 0, 'Purchase order requires at least one item');

  return {
    shopId: resolvedShopId,
    poDate: values.poDate,
    poNumber: values.useManualPoNumber ? values.poNumberManual?.trim() || undefined : undefined,
    supplier: values.supplier,
    contractId: sourceType === 'CONTRACT' ? sourceContractId : undefined,
    rfqId: sourceType === 'RFQ' ? sourceRfqId : undefined,
    remarks: encodePoFormRemarks(values, shop),
    items: values.items.map((it) => {
      const hasProduct = Boolean(it.productId?.trim());
      const hasDescription = Boolean(it.lineDescription?.trim());
      devAssert(hasProduct || hasDescription, 'Purchase order item requires a product or description');
      devAssert(it.orderQty > 0, 'Purchase order qty must be > 0');
      devAssert(it.rate > 0, 'Purchase order rate must be > 0');
      return {
        productId: hasProduct ? it.productId!.trim() : undefined,
        rfqItemId: it.rfqItemId,
        lineDescription: it.lineDescription?.trim() || undefined,
        lineCategory: it.lineCategory?.trim() || (hasDescription && !hasProduct ? 'Service' : undefined),
        orderQty: it.orderQty,
        rate: it.rate,
        ...(hasProduct && it.uom?.trim() ? { uom: it.uom.trim() } : {}),
      };
    }),
  };
}

export type ProductFormPlant = {
  /** Id of the saved assignment being edited; absent for a plant added in this form. */
  id?: string;
  shopId: string;
  storageLocationId?: string;
  openingStock: number;
  batchNumber?: string;
  expiryDate?: string;
  minStockLevel: number;
  maxStockLevel?: number | null;
  reorderQty?: number | null;
  isActive?: boolean;
};

export type ProductFormSpecification = {
  label: string;
  value: string;
};

export type ProductFormValues = {
  productCode: string;
  description: string;
  category: string;
  /** Undefined when the field is hidden by config: the stored value is then left alone. */
  hsnCode?: string;
  materialGroup?: string;
  drawingReference?: string;
  brand?: string;
  taxPreference?: TaxPreference;
  gstRate?: number;
  purchasePrice: number;
  sellingPrice: number;
  /** Null when blank: omitted on create, cleared on update. Undefined leaves it alone. */
  mrp?: number | null;
  uom: string;
  isActive: boolean;
  plants: ProductFormPlant[];
  specifications: ProductFormSpecification[];
};

/** Trimmed text; a blank value is omitted on create and sent as null (clear it) on update. */
function optionalText(value: string | undefined, mode: 'create' | 'update'): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed) return trimmed;
  return mode === 'update' ? null : undefined;
}

/** The YYYY-MM-DD day of an expiry value (a date input value or a stored ISO timestamp). */
function expiryDay(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, 10) : undefined;
}

export function mapProductFormToPayload(args: {
  values: ProductFormValues;
  finalProductCode: string;
  mode: 'create';
}): CreateProductPayload;
export function mapProductFormToPayload(args: {
  values: ProductFormValues;
  finalProductCode: string;
  mode: 'update';
}): UpdateProductPayload;
export function mapProductFormToPayload(args: {
  values: ProductFormValues;
  finalProductCode: string;
  mode: 'create' | 'update';
}): CreateProductPayload | UpdateProductPayload {
  const { values, finalProductCode, mode } = args;
  devAssert(Boolean(finalProductCode), 'Product code is required');
  devAssert(values.plants.length > 0, 'Product requires at least one plant assignment');

  const plants = values.plants.map((plant) => {
    devAssert(Boolean(plant.shopId), 'Plant assignment requires a shop');
    return {
      // Existing assignments go back with their id: the API then keeps their
      // opening stock and does not ask for batch/expiry again.
      ...(mode === 'update' && plant.id ? { id: plant.id } : {}),
      shopId: plant.shopId,
      storageLocationId: plant.storageLocationId?.trim() ? plant.storageLocationId : undefined,
      openingStock: Number(plant.openingStock ?? 0),
      batchNumber: plant.batchNumber?.trim() ? plant.batchNumber.trim() : undefined,
      expiryDate: expiryDay(plant.expiryDate),
      minStockLevel: Number(plant.minStockLevel ?? 0),
      maxStockLevel: plant.maxStockLevel == null ? undefined : Number(plant.maxStockLevel),
      reorderQty: plant.reorderQty == null ? undefined : Number(plant.reorderQty),
      isActive: plant.isActive ?? true,
    };
  });

  const payload = {
    productCode: finalProductCode,
    description: values.description,
    uom: normalizeUom(values.uom),
    category: values.category,
    hsnCode: optionalText(values.hsnCode, mode),
    materialGroup: optionalText(values.materialGroup, mode),
    drawingReference: optionalText(values.drawingReference, mode),
    brand: optionalText(values.brand, mode),
    // Left out unless given: a create gets the category's suggested rate and is taxable; an edit keeps what is stored.
    taxPreference: values.taxPreference,
    gstRate: values.gstRate,
    purchasePrice: values.purchasePrice,
    sellingPrice: values.sellingPrice,
    mrp: values.mrp === undefined ? undefined : values.mrp === null ? (mode === 'update' ? null : undefined) : values.mrp,
    isActive: values.isActive,
    plants,
    specifications: values.specifications
      .filter((spec) => spec.label.trim() && spec.value.trim())
      .map((spec) => ({ label: spec.label.trim(), value: spec.value.trim() })),
  };

  if (mode === 'create') return payload as CreateProductPayload;
  return payload as UpdateProductPayload;
}

type UserFormValues = {
  name: string;
  email: string;
  password?: string;
  roleId: string;
  isActive: boolean;
};

export function mapUserFormToCreatePayload(args: {
  values: UserFormValues;
  resolvedShopId: string | null;
}): CreateUserPayload {
  const { values, resolvedShopId } = args;
  devAssert(Boolean(values.email), 'User email is required');
  devAssert(Boolean(values.password), 'User password is required');
  return {
    name: values.name,
    email: values.email,
    password: values.password ?? '',
    roleId: values.roleId,
    shopId: resolvedShopId,
    isActive: values.isActive,
  };
}

export function mapUserFormToUpdatePayload(args: {
  id: string;
  values: UserFormValues;
  resolvedShopId: string | null;
}): UpdateUserPayload & { id: string } {
  const { id, values, resolvedShopId } = args;
  const payload: UpdateUserPayload & { id: string } = {
    id,
    name: values.name,
    roleId: values.roleId,
    shopId: resolvedShopId,
    isActive: values.isActive,
  };
  if (values.password) payload.password = values.password;
  return payload;
}
