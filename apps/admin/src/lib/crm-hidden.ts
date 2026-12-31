import type { CrmSetup } from './crm-setup-api';

/** As in the API's schema. */
export const HIDE_FROM = [
  { role: 'SALES', label: 'Sales' },
  { role: 'EMPLOYEE', label: 'Employee' },
  { role: 'SHOP_USER', label: 'Shop user' },
  { role: 'VIEWER', label: 'Viewer' },
  { role: 'INVENTORY_MANAGER', label: 'Inventory manager' },
  { role: 'PURCHASE_MANAGER', label: 'Purchase manager' },
  { role: 'WAREHOUSE_STAFF', label: 'Warehouse staff' },
  { role: 'ACCOUNTANT', label: 'Accountant' },
] as const;
export type HiddenRole = (typeof HIDE_FROM)[number]['role'];

/** The budget, and the shop's own questions and fields. The need and the delivery date are always shown. */
export const answersToHide = (setup: CrmSetup): { key: string; label: string }[] => [
  { key: 'budget', label: 'Budget' },
  ...[...setup.questions.filter((one) => !['need', 'budget', 'needed_by'].includes(one.key)), ...setup.fields.filter((one) => one.type !== 'file')].map((one) => ({ key: one.key, label: one.label })),
];

export const hiddenFromRoles = (setup: CrmSetup, key: string): HiddenRole[] => setup.hidden.find((one) => one.key === key)?.roles ?? [];
