/** What a job can say, from the website's features/hr/job/job-text. */
export const LEGAL_GROUPS = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'SUPERVISOR', label: 'Supervisor' },
  { value: 'WORKER', label: 'Worker' },
  { value: 'TRAVELLING', label: 'Mainly travelling' },
] as const;
export const LEAVING_KINDS = [
  { value: 'RESIGNED', label: 'Resigned' },
  { value: 'DISMISSED', label: 'Dismissed' },
  { value: 'RETRENCHED', label: 'Retrenched' },
  { value: 'CONTRACT_ENDED', label: 'Contract ended' },
  { value: 'RETIRED', label: 'Retired' },
  { value: 'DIED', label: 'Died' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const labelOf = (list: readonly { value: string; label: string }[], value: string): string => list.find((entry) => entry.value === value)?.label ?? value;
