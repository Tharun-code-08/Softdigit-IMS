import { useMobileConfig } from '@/hooks/use-mobile-config';
import { serverCan } from '@/lib/server-can';

/** Whether the server can do what `name` stands for; false until the settings have loaded, and with an older server. */
export function useServerCan(name: string): boolean {
  return serverCan(useMobileConfig({ passive: true }).data, name);
}
