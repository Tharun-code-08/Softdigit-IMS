/**
 * A customer in a form's picker. The list answers each row's shop as `shopId` with `shop.shopName`
 * (no id inside `shop`), so both are put together here: choosing a customer then sets the shop.
 */
import type { Customer } from '@/hooks/use-master-data';

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function toCustomerChoice(row: Record<string, unknown>): Customer {
  const shop = (row.shop ?? null) as { id?: unknown; shopName?: unknown } | null;
  const shopId = text(row.shopId) ?? text(shop?.id);
  return {
    id: String(row.id ?? ''),
    customerCode: String(row.customerCode ?? ''),
    customerName: String(row.customerName ?? ''),
    phone: text(row.phone),
    email: text(row.email),
    isActive: row.isActive !== false,
    shop: shopId ? { id: shopId, shopName: text(shop?.shopName) ?? '' } : null,
  };
}

/** The first few to offer: switched-off customers are left out. */
export function offeredCustomers(customers: readonly Customer[], most = 8): Customer[] {
  return customers.filter((c) => c.isActive).slice(0, most);
}

/** The customer a form keeps once chosen. */
export type PickedCustomer = { id: string; customerName: string; customerCode?: string | null; shopId?: string; shopName?: string };

export function pickedCustomer(c: Customer): PickedCustomer {
  return { id: c.id, customerName: c.customerName, customerCode: c.customerCode, ...(c.shop?.id ? { shopId: c.shop.id, shopName: c.shop.shopName } : {}) };
}

/** The name of the customer's shop when that is another one than the shop of the document, or null. */
export const otherShopOf = ({ shopId, shopName }: PickedCustomer, documentShopId: string): string | null =>
  shopId && documentShopId && shopId !== documentShopId ? shopName || 'their shop' : null;
