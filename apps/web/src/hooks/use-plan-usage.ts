import { useQuery } from '@tanstack/react-query';
import { integrationsApi, integrationKeys } from '@/api/integrations';
import { useShops } from '@/hooks/use-shops';
import { useUsers } from '@/hooks/use-users';

export type PlanUsage = {
  /** What the workspace uses now; null while it loads or when the screen cannot read it (that row is left out). */
  users: number | null;
  shops: number | null;
  integrations: number | null;
};

/**
 * What the workspace uses against its plan, from the lists the app already reads: the people with a seat, the shops and
 * the integration connections. Products are not here: the API counts active products per shop in a way no list endpoint
 * repeats, so the page leaves that row out rather than show a figure that can disagree with the limit.
 */
export function usePlanUsage(enabled = true): PlanUsage {
  const users = useUsers(enabled);
  const shops = useShops();
  const integrations = useQuery({ queryKey: integrationKeys.connections, queryFn: integrationsApi.connections, enabled, retry: false });
  return {
    users: users.data ? users.data.length : null,
    shops: shops.data ? shops.data.length : null,
    integrations: integrations.data ? integrations.data.length : null,
  };
}
