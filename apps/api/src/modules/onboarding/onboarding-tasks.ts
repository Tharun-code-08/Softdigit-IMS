import { ImportDomain } from '@prisma/client';

export type OnboardingStep = 'business' | 'configuration' | 'template' | 'data' | 'verification';

export type TaskDefinition = {
  key: string;
  label: string;
  description: string;
  step: OnboardingStep;
  /** Must be completed (or, when skippable, explicitly skipped) before onboarding can finish. */
  mandatory: boolean;
  /** May be skipped with a recorded reason. */
  skippable: boolean;
  dependsOn: string[];
  /** For import tasks: the domain whose completed import satisfies it. */
  importDomain?: ImportDomain;
  /** Where in the app the task is done. */
  path: string;
};

export const ONBOARDING_TASKS: TaskDefinition[] = [
  { key: 'business_profile', label: 'Complete business profile', description: 'Name, industry, address, contact, financial year and tax settings.', step: 'business', mandatory: true, skippable: false, dependsOn: [], path: '/onboarding/setup?step=business' },
  { key: 'regional_settings', label: 'Configure regional settings', description: 'Currency, time zone and locale used for documents and reports.', step: 'business', mandatory: true, skippable: false, dependsOn: ['business_profile'], path: '/onboarding/setup?step=business' },
  { key: 'locations', label: 'Configure stores and warehouses', description: 'At least one active store or warehouse to hold stock and customers.', step: 'configuration', mandatory: true, skippable: false, dependsOn: ['business_profile'], path: '/onboarding/setup?step=configuration' },
  { key: 'industry_template', label: 'Select an industry template', description: 'Start from a configuration made for your industry, previewed before it is applied.', step: 'template', mandatory: true, skippable: true, dependsOn: ['business_profile'], path: '/onboarding/templates' },
  { key: 'business_modules', label: 'Configure business modules', description: 'Choose the modules you use and publish the configuration.', step: 'configuration', mandatory: true, skippable: false, dependsOn: ['business_profile'], path: '/onboarding/setup?step=configuration' },
  { key: 'import_products', label: 'Import products', description: 'Bring in your item master.', step: 'data', mandatory: true, skippable: true, dependsOn: ['locations', 'business_modules'], importDomain: ImportDomain.PRODUCTS, path: '/imports?domain=PRODUCTS' },
  { key: 'import_suppliers', label: 'Import suppliers', description: 'Bring in the vendors you buy from.', step: 'data', mandatory: true, skippable: true, dependsOn: ['business_modules'], importDomain: ImportDomain.SUPPLIERS, path: '/imports?domain=SUPPLIERS' },
  { key: 'import_customers', label: 'Import customers', description: 'Bring in the people and businesses you sell to.', step: 'data', mandatory: true, skippable: true, dependsOn: ['locations', 'business_modules'], importDomain: ImportDomain.CUSTOMERS, path: '/imports?domain=CUSTOMERS' },
  { key: 'import_opening_stock', label: 'Import opening stock', description: 'Quantities on hand at go-live, posted to the stock ledger.', step: 'data', mandatory: true, skippable: true, dependsOn: ['import_products', 'locations'], importDomain: ImportDomain.OPENING_STOCK, path: '/imports?domain=OPENING_STOCK' },
  { key: 'import_opening_balances', label: 'Import opening balances', description: 'Receivables, payables, cash and bank balances at go-live.', step: 'data', mandatory: true, skippable: true, dependsOn: ['import_customers', 'import_suppliers', 'locations'], importDomain: ImportDomain.OPENING_BALANCES, path: '/imports?domain=OPENING_BALANCES' },
  { key: 'verify_migration', label: 'Verify migration', description: 'Check configuration, imports and ledger reconciliation before going live.', step: 'verification', mandatory: true, skippable: false, dependsOn: ['business_profile', 'regional_settings', 'locations', 'industry_template', 'business_modules', 'import_products', 'import_suppliers', 'import_customers', 'import_opening_stock', 'import_opening_balances'], path: '/onboarding/setup?step=verification' },
  { key: 'complete_onboarding', label: 'Complete onboarding', description: 'Mark the organisation as live.', step: 'verification', mandatory: true, skippable: false, dependsOn: ['verify_migration'], path: '/onboarding/setup?step=verification' },
];

export const TASK_KEYS = new Set(ONBOARDING_TASKS.map((t) => t.key));

export function taskDefinition(key: string): TaskDefinition | undefined {
  return ONBOARDING_TASKS.find((t) => t.key === key);
}

export type TaskState = 'PENDING' | 'COMPLETED' | 'SKIPPED';

/** A task is satisfied when completed, or skipped when it may be. */
export function isSatisfied(def: TaskDefinition, status: TaskState): boolean {
  return status === 'COMPLETED' || (def.skippable && status === 'SKIPPED');
}

/** Dependencies of `def` that are not yet satisfied. */
export function blockedBy(def: TaskDefinition, statuses: Map<string, TaskState>): string[] {
  return def.dependsOn.filter((key) => {
    const dep = taskDefinition(key);
    return !dep || !isSatisfied(dep, statuses.get(key) ?? 'PENDING');
  });
}

/** Percent of tasks satisfied (completed or skipped). */
export function progressPercent(statuses: Map<string, TaskState>): number {
  const satisfied = ONBOARDING_TASKS.filter((t) => isSatisfied(t, statuses.get(t.key) ?? 'PENDING')).length;
  return Math.round((satisfied / ONBOARDING_TASKS.length) * 100);
}
