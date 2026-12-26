import { useHrSettings } from '@/hooks/use-hr-settings';

/** Who approves a payroll run, for the Owner who gives somebody the HR role. Only the new payroll lets the Owner choose it. */
export function useApprovalSentence(): string {
  const setting = useHrSettings().data?.find(({ key }) => String(key) === 'PAYROLL_APPROVAL');
  if (!setting) return 'Only you can approve a payroll run.';
  return setting.now.value === 'HR'
    ? 'They can also approve a payroll run without the pay of anybody in HR.'
    : 'Only you can approve a payroll run, unless you choose otherwise on Pay setup.';
}
