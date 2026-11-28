import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { parseRemembered } from '@/lib/auth/workspace-rules';

/**
 * The workspace this phone used last, per person (mobile roadmap P7). Kept in the phone's secure
 * storage; it stays after signing out on purpose, like the remembered-phone token.
 */
const KEY = 'phone_workspace_v1';

export async function getPhoneWorkspace(userId: string): Promise<string | null> {
  try {
    return parseRemembered(await SecureStore.getItemAsync(KEY))[userId] ?? null;
  } catch {
    return null;
  }
}

export async function setPhoneWorkspace(userId: string, companyId: string | null | undefined): Promise<void> {
  if (!companyId) return;
  try {
    const all = parseRemembered(await SecureStore.getItemAsync(KEY));
    all[userId] = companyId;
    await SecureStore.setItemAsync(KEY, JSON.stringify(all));
  } catch {
    // Without it the next sign-in opens the server's choice (or asks again).
  }
}

/** Set by a fresh sign-in, cleared once the workspace for this phone is settled. */
export const useWorkspaceChoice = create<{ pending: boolean; setPending: (pending: boolean) => void }>((set) => ({
  pending: false,
  setPending: (pending) => set({ pending }),
}));
