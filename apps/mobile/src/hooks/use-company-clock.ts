import { useMobileConfig } from '@/hooks/use-mobile-config';
import { setCompanyZone } from '@/lib/kit/clock';

/**
 * Sets the clocks of the app (lib/kit/clock) to those of the company, while drawing, so that the first page already has
 * them. Answers the zone: the pages of HR are drawn anew when it becomes another one.
 */
export function useCompanyClock(): string {
  return setCompanyZone(useMobileConfig({ passive: true }).data?.regional?.timeZone);
}
