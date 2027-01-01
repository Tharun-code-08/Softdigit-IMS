import * as SecureStore from 'expo-secure-store';

/** Which app (Inventory, Accounting, CRM or HR) each person last used on this phone (mobile 2.1). */
const KEY = 'phone_last_app';

function parse(raw: string | null): Record<string, string> {
  try {
    const value = raw ? (JSON.parse(raw) as unknown) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export async function getLastApp(userId: string): Promise<string | null> {
  try {
    return parse(await SecureStore.getItemAsync(KEY))[userId] ?? null;
  } catch {
    return null;
  }
}

export async function setLastApp(userId: string, app: string): Promise<void> {
  try {
    const all = parse(await SecureStore.getItemAsync(KEY));
    if (all[userId] === app) return;
    all[userId] = app;
    await SecureStore.setItemAsync(KEY, JSON.stringify(all));
  } catch {
    // Without it the phone opens Inventory next time.
  }
}
