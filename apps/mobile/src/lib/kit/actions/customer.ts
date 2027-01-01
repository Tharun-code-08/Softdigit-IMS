import { needs, needsBills, type RecordAction } from '@/lib/kit/actions';

export type CustomerFacts = { id: string; isActive: boolean };
export type CustomerAction = 'new-invoice' | 'new-order' | 'new-quote' | 'edit';

/** Each opens another page. One that is not in use any more is not offered on new documents. */
export const CUSTOMER_ACTIONS: readonly RecordAction<CustomerFacts, CustomerAction>[] = [
  { id: 'new-invoice', label: 'New invoice', icon: 'add', when: ({ isActive }, { sees }) => isActive && sees('invoices'), may: needsBills },
  { id: 'new-order', label: 'New sales order', icon: 'cart-outline', when: ({ isActive }, { sees }) => isActive && sees('sales-orders'), may: needs('shop:write') },
  { id: 'new-quote', label: 'New quote', icon: 'pricetag-outline', when: ({ isActive }, { sees }) => isActive && sees('quotations'), may: needs('shop:write') },
  { id: 'edit', label: 'Edit customer', icon: 'create-outline', isAside: true, when: () => true, may: needs('shop:write') },
];
