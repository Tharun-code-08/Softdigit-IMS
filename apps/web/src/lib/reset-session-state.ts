import { useSupportStore } from '@/lib/support-store';
import type { QueryClient } from '@tanstack/react-query';
import { useAssistantStore } from '@/lib/assistant-store';
import { useWalkthroughStore } from '@/lib/walkthrough';

const TENANT_LOCAL_PREFIX = 'ims.productCategories';
const LEGACY_AUTH_STORAGE_KEY = 'retail-ims-auth';

export function resetClientSessionState(queryClient?: QueryClient) {
  if (queryClient) {
    queryClient.clear();
  }

  // The assistant chat can hold business data: the next person in this tab must not see it.
  useAssistantStore.getState().clear();
  useAssistantStore.getState().setOpen(false);
  useWalkthroughStore.getState().close();
  useSupportStore.getState().clear();

  if (typeof window === 'undefined') return;

  for (let i = localStorage.length - 1; i >= 0; i -= 1) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key === LEGACY_AUTH_STORAGE_KEY) {
      localStorage.removeItem(key);
      continue;
    }
    if (key === TENANT_LOCAL_PREFIX || key.startsWith(`${TENANT_LOCAL_PREFIX}.`)) {
      localStorage.removeItem(key);
    }
  }
}
