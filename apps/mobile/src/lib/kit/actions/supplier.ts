import { needs, needsBills, type RecordAction } from '@/lib/kit/actions';
import { ONE_TIME_SUPPLIER_CODE } from '@/lib/supplier-form';

export type SupplierFacts = { id: string; supplierCode: string; isActive: boolean };
export type SupplierAction = 'new-order' | 'new-bill' | 'edit';

/** Each opens another page. One that is not in use any more is not offered on new documents. */
export const SUPPLIER_ACTIONS: readonly RecordAction<SupplierFacts, SupplierAction>[] = [
  {
    id: 'new-order',
    label: 'New purchase order',
    icon: 'document-text-outline',
    // An order to the One Time Supplier names the seller, which is chosen in the form.
    when: ({ isActive, supplierCode }, { sees }) => isActive && supplierCode !== ONE_TIME_SUPPLIER_CODE && sees('purchase-orders'),
    may: needs('purchase_order:create'),
  },
  { id: 'new-bill', label: 'New bill', icon: 'add', when: ({ isActive }, { sees }) => isActive && sees('supplier-bills'), may: needsBills },
  { id: 'edit', label: 'Edit supplier', icon: 'create-outline', isAside: true, when: () => true, may: needs('supplier:write') },
];
