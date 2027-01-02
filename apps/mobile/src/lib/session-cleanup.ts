import { clearSession } from '@/lib/secure-storage';
import { clearQueryCache, forgetWorkCopy, queryClient } from '@/lib/query-client';
import { loadWorkingShop } from '@/lib/working-shop-storage';
import { forgetRestoreKey } from '@/lib/auth/restore-key-marks';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { useAccessStore } from '@/store/accessStore';
import { useAssistantStore } from '@/store/assistantStore';
import { useRestoreStore } from '@/store/restoreStore';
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
  useRestoreStore.getState().clear();
  // Noted before the session goes: nobody who has signed out may come back by their key, here or on the next phone.
  await Promise.all([clearQueryCache(), forgetRestoreKey()]);
  await clearSession();
}

/**
 * The app goes on with another person or in another company. Their shop is read first, as the pages ask the server at once. Then everything of
 * the one before goes and `open` puts the new session in place, in one step: no page draws or asks anything in between. False, and nothing is
 * changed, when `stillWanted` says so by then.
 */
export async function moveToCompany(user: AuthUser, open: () => void, stillWanted: () => boolean = () => true): Promise<boolean> {
  await loadWorkingShop(user);
  if (!stillWanted()) return false;
  clearWorkspaceChat();
  // "Plan ended" was about the company being left.
  useAccessStore.getState().dismissReadOnly();
  // The memory is empty when this returns; the copy on the phone goes meanwhile.
  const cleared = clearQueryCache();
  open();
  await cleared;
  return true;
}

/** The person may do other things than before: what stands on a page is read again at once, and the rest when it is next shown. */
export function readAllAnew(): void {
  void forgetWorkCopy();
  void queryClient.invalidateQueries();
}

/**
 * Support chat belongs to one person in one workspace: its draft and unsent messages are dropped on sign-out and on
 * every workspace switch, so they never reach another workspace's conversation. Memory only, so nothing is on disk.
 */
function clearWorkspaceChat(): void {
  useSupportStore.getState().clear();
}
