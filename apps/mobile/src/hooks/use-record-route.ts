import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneOff } from '@/hooks/use-phone-switches';
import { recordRoute, type TaskRecord } from '@/lib/assistant-draft';
import { gateFor } from '@/lib/route-gates';

/** The page of a record that the chat names, or null where the phone has none or this person cannot open it. */
export function useRecordRoute(): (record: Pick<TaskRecord, 'kind' | 'id'>) => string | null {
  const config = useMobileConfig({ passive: true }).data;
  const phoneOff = usePhoneOff();
  return (record) => {
    const route = recordRoute(record);
    return route && gateFor(route, { config, phoneOff, loading: false, refused: false }).kind === 'open' ? route : null;
  };
}
