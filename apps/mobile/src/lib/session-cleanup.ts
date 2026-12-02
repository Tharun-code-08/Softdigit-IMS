import { clearSession } from '@/lib/secure-storage';
import { clearQueryCache } from '@/lib/query-client';
import { useAuthStore } from '@/store/authStore';
import { useAssistantStore } from '@/store/assistantStore';

/**
 * Removes everything that belongs to the signed-in user from this device:
 * tokens, the in-memory session and cached company data (notifications included).
 * Every sign-out path (manual, rejected refresh at startup, rejected refresh
 * mid-session) must go through here so the next user never sees stale data.
 *
 * Kept free of any import from `@/api/client` so the client can use it too.
 */
export async function clearLocalSession(): Promise<void> {
  useAuthStore.getState().clear();
  // The Ask AI chat goes with the session.
  useAssistantStore.getState().clear();
  await clearQueryCache();
  await clearSession();
}
