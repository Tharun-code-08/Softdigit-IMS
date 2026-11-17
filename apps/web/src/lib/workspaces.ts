import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { resetClientSessionState } from '@/lib/reset-session-state';
import { dashboardHomePath } from '@/lib/roles';
import { useAuthStore, type Workspace } from '@/store/authStore';

/** The workspace this session is in, by name (null for a single, unnamed one). */
export function activeWorkspace(workspaces: Workspace[] | undefined): Workspace | null {
  return workspaces?.find((w) => w.active) ?? null;
}

/**
 * Switches this session to another company the person belongs to. Everything cached for
 * the old company goes: query cache and per-page session memory (remembered shops,
 * filters). The app then reloads at the new company's home, so no screen keeps old data.
 */
export async function switchWorkspace(companyId: string, queryClient?: QueryClient) {
  const response = await api.post('/auth/workspaces/switch', { companyId });
  resetClientSessionState(queryClient);
  try {
    sessionStorage.clear();
  } catch {
    // Storage blocked: nothing remembered to clear.
  }
  await initializeSessionFromAuthResponse(response.data, queryClient);
  window.location.assign(dashboardHomePath(useAuthStore.getState().user?.role));
}
