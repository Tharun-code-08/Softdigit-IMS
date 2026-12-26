import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { closeDoor, describeDoor, doorNews, setDoor, useHrDoor, type HrAccess, type HrCodeChannel, type HrCodeMethod } from '@/lib/hr-door';

const OTHER_TABS = 'hr-door';

/** Asks how the door stands. The API client adds how long nobody has touched the page, so it also counts as a use. */
export async function askHrAccess(): Promise<HrAccess | null> {
  const before = doorNews();
  const answer = apiData<Partial<HrAccess> | null>(await api.get('/auth/hr-access', { timeout: 20_000 }));
  if (typeof answer?.applies !== 'boolean') return null;
  // Something newer is known by now, such as a lock pressed in the meantime.
  if (doorNews() === before) setDoor(answer);
  else describeDoor(answer);
  return answer as HrAccess;
}

export async function sendHrCode(channel: HrCodeChannel) {
  return apiData<{ phone: string; channel: HrCodeChannel; testCode: string | null }>(await api.post('/auth/hr-access/code', { channel }));
}

export async function openWithCode(code: string, method: HrCodeMethod) {
  setDoor(apiData<Partial<HrAccess>>(await api.post('/auth/hr-access/confirm', { code, method })), true);
  tellOtherTabs('opened');
}

/** Covers the pages here at once, in the other tabs of this browser too, and then on the server. */
export async function lockHr() {
  closeDoor('LOCKED');
  useHrDoor.setState({ lockFailed: false });
  tellOtherTabs('locked');
  try {
    await api.post('/auth/hr-access/lock');
  } catch {
    useHrDoor.setState({ lockFailed: true });
  }
}

/** All tabs share one sign-in. The value only has to be new each time, or the browser tells nobody. */
function tellOtherTabs(what: 'opened' | 'locked') {
  try {
    localStorage.setItem(OTHER_TABS, `${what} ${Date.now()}`);
  } catch {
    // Storage is blocked: the other tabs hear it from the server within a minute.
  }
}

export function onOtherTab(react: (what: 'opened' | 'locked') => void): () => void {
  const listen = ({ key, newValue }: StorageEvent) => {
    if (key === OTHER_TABS && newValue) react(newValue.startsWith('locked') ? 'locked' : 'opened');
  };
  window.addEventListener('storage', listen);
  return () => window.removeEventListener('storage', listen);
}

const HR_DATA = new Set(['attendance', 'check-in-rules', 'employees', 'employee-edit', 'payroll', 'staff-logins', 'hr-documents', 'hr-history', 'hr-home', 'hr-leave', 'hr-months', 'hr-notice', 'hr-permission', 'hr-settings', 'hr-setup', 'hr-setup-list', 'hr-roles', 'roster']);
/** What the company has switched on says nothing about anybody, and the menu needs it. */
const isHrData = ({ queryKey }: { queryKey: readonly unknown[] }) => HR_DATA.has(String(queryKey[0])) && queryKey[1] !== 'available';

/** Takes what HR has loaded out of the memory of the site; with `keepPage`, all but what the page on the screen uses. */
export function forgetHrData(queryClient: QueryClient, { keepPage = false } = {}) {
  queryClient.removeQueries({ predicate: isHrData, type: keepPage ? 'inactive' : 'all' });
}

/** After the code: loads again what is on the screen, and what was refused while the pages were locked. */
export function reloadHrData(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ predicate: ({ queryKey }) => HR_DATA.has(String(queryKey[0])) });
}
