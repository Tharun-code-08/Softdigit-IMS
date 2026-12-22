import { useQuery } from '@tanstack/react-query';
import { overviewApi } from './overview-api';

/**
 * One workspace's figures, shared by the header and the Overview tab. The API records each read on the audit trail, so
 * it is read once per visit: not again on focus or when moving between tabs.
 */
export const useTenantOverview = (companyId: string) =>
  useQuery({ queryKey: ['tenant', companyId, 'overview'], queryFn: () => overviewApi.tenant(companyId), staleTime: 5 * 60_000, refetchOnWindowFocus: false });
