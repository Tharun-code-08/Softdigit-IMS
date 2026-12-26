import { useHrSettings } from '@/hooks/use-hr-settings';

/** Who approves a payroll run, for the Owner who gives somebody the HR role. Only the new payroll lets the Owner choose it. */
export function useApprovalSentence(): string {
  const { data, isError } = useHrSettings();
  // Not known is something else than no such setting.
  if (data === undefined) return isError ? 'Who can approve a payroll run did not load. Look on Pay setup first.' : 'Loading who can approve a payroll run.';
  const setting = data?.find(({ key }) => String(key) === 'PAYROLL_APPROVAL');
  if (!setting) return 'Only you can approve a payroll run.';
  return setting.now.value === 'HR'
    ? 'They can also approve a payroll run without the pay of anybody in HR.'
    : 'Only you can approve a payroll run, unless you choose otherwise on Pay setup.';
}
