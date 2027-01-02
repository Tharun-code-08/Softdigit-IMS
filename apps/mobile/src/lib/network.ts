import { useSyncExternalStore } from 'react';
import NetInfo from '@react-native-community/netinfo';

/**
 * Connectivity as the device reports it.
 *
 * Deliberately `isConnected` only, not `isInternetReachable`: shops that run
 * the API on their own network have a connection without public internet,
 * and must not be treated as offline.
 *
 * React Query's onlineManager is left alone on purpose. Pausing queries while
 * offline would leave screens in an endless "empty" state; letting them fail
 * shows the retry state, and `onReconnect` refetches when the link returns.
 */
let online = true;
let installed = false;
const listeners = new Set<() => void>();
const reconnectHandlers = new Set<() => void>();

function setOnline(next: boolean) {
  if (next === online) return;
  const wasOffline = !online;
  online = next;
  listeners.forEach((listener) => listener());
  if (next && wasOffline) reconnectHandlers.forEach((handler) => handler());
}

export function installNetworkListener(): void {
  if (installed) return;
  installed = true;
  NetInfo.addEventListener((state) => setOnline(state.isConnected !== false));
}

export function isOnline(): boolean {
  return online;
}

/** Whether what is sent now goes over mobile data, which the person pays for. Not known counts as no. */
export async function isOnMobileData(): Promise<boolean> {
  try {
    return String((await NetInfo.fetch()).type) === 'cellular';
  } catch {
    return false;
  }
}

/** Runs `handler` each time the device goes from offline to online. Returns an unsubscribe. */
export function onReconnect(handler: () => void): () => void {
  reconnectHandlers.add(handler);
  return () => reconnectHandlers.delete(handler);
}

export function useIsOnline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => online,
  );
}

/** Test helper. */
export function setOnlineForTests(next: boolean): void {
  setOnline(next);
}
