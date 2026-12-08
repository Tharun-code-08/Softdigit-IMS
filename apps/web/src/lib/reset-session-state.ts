import { useSupportStore } from '@/lib/support-store';
import type { QueryClient } from '@tanstack/react-query';
import { useAssistantStore } from '@/lib/assistant-store';
import { useWalkthroughStore } from '@/lib/walkthrough';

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

  localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
  // Old per-browser category lists ("ims.productCategories.<company>") are kept: they are sent to
  // the server the next time someone of that company signs in here, then removed.
}
