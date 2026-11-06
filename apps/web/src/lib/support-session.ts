const KEY = 'retail-ims-support-session-id';

export function activeSupportSessionId() {
  return typeof window === 'undefined' ? null : window.sessionStorage.getItem(KEY);
}

export function setActiveSupportSessionId(id: string) {
  window.sessionStorage.setItem(KEY, id);
  window.dispatchEvent(new Event('support-session-changed'));
}

export function clearActiveSupportSessionId() {
  window.sessionStorage.removeItem(KEY);
  window.dispatchEvent(new Event('support-session-changed'));
}
