import { clearSession } from '@/lib/secure-storage';
import { clearQueryCache } from '@/lib/query-client';
import { useAuthStore } from '@/store/authStore';
import { useAccessStore } from '@/store/accessStore';
import { useAssistantStore } from '@/store/assistantStore';
import { useSupportStore } from '@/store/supportStore';
import { useWorkingShopStore } from '@/store/workingShopStore';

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
  useWorkingShopStore.getState().clear();
  // "Plan ended" was about this session's company; the reason for a forced sign-out stays, for the sign-in screen.
  useAccessStore.getState().dismissReadOnly();
  // The Ask AI chat goes with the session.
  useAssistantStore.getState().clear();
  clearWorkspaceChat();
  await clearQueryCache();
  await clearSession();
}

/**
 * Support chat belongs to one person in one workspace: its draft and unsent messages are dropped on sign-out and on
 * every workspace switch, so they never reach another workspace's conversation. Memory only, so nothing is on disk.
 */
export function clearWorkspaceChat(): void {
  useSupportStore.getState().clear();
}
