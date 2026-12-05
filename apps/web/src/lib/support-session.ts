const KEY = 'retail-ims-support-session-id';

export type ActiveSupportSession = { id: string; tenantName?: string; operatorName?: string; purpose?: string; expiresAt?: string; permissions?: string[] };

export function activeSupportSessionId() {
  return activeSupportSession()?.id ?? null;
}

export function setActiveSupportSessionId(id: string) {
  setActiveSupportSession({ id });
}

export function activeSupportSession(): ActiveSupportSession | null {
  if (typeof window === 'undefined') return null;
  const raw = window.sessionStorage.getItem(KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as ActiveSupportSession; } catch { return { id: raw }; }
}

export function setActiveSupportSession(session: ActiveSupportSession) {
  window.sessionStorage.setItem(KEY, JSON.stringify(session));
  window.dispatchEvent(new Event('support-session-changed'));
}

export function clearActiveSupportSessionId() {
  window.sessionStorage.removeItem(KEY);
  window.dispatchEvent(new Event('support-session-changed'));
}

/**
 * Ends the support session on the server, then forgets it here. Clearing only this tab would leave the access open
 * until it expires. If the server refuses (it already ended or expired), it is forgotten here all the same.
 */
export async function endSupportSession(post: (url: string) => Promise<unknown>): Promise<boolean> {
  const id = activeSupportSessionId();
  let ended = false;
  if (id) {
    try {
      await post(`/support-sessions/${id}/end`);
      ended = true;
    } catch {
      ended = false;
    }
  }
  clearActiveSupportSessionId();
  return ended;
}
