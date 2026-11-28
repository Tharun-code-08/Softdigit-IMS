import * as SecureStore from 'expo-secure-store';
import { PENDING_INVITE_MS, parsePendingInvite } from '@/lib/auth/invite-rules';

/**
 * An invitation opened before signing in to an existing account (mobile roadmap P8): kept for up
 * to an hour, so "Join …?" appears right after the next sign-in on this phone.
 */
const KEY = 'pending_invite_v1';

export async function savePendingInvite(token: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify({ token, savedAt: Date.now() }));
  } catch {
    // Without it the person opens the invitation link again after signing in.
  }
}

export async function loadPendingInvite(): Promise<string | null> {
  try {
    return parsePendingInvite(await SecureStore.getItemAsync(KEY), Date.now(), PENDING_INVITE_MS);
  } catch {
    return null;
  }
}

export async function clearPendingInvite(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Expires on its own within the hour.
  }
}
