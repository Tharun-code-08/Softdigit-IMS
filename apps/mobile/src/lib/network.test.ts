import { describe, expect, it, vi } from 'vitest';

const netinfo = vi.hoisted(() => ({ fetch: async (): Promise<{ type: string }> => ({ type: 'wifi' }), listener: undefined as undefined | ((state: { isConnected: boolean | null; isInternetReachable?: boolean | null }) => void) }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: () => netinfo.fetch(),
    addEventListener: (listener: typeof netinfo.listener) => {
      netinfo.listener = listener;
      return () => undefined;
    },
  },
}));

import { installNetworkListener, isOnline, isOnMobileData, onReconnect } from './network';

describe('network status', () => {
  it('follows isConnected and fires reconnect handlers only on offline -> online', () => {
    installNetworkListener();
    const reconnected = vi.fn();
    const unsubscribe = onReconnect(reconnected);

    expect(isOnline()).toBe(true);
    netinfo.listener?.({ isConnected: true });
    expect(reconnected).not.toHaveBeenCalled();

    netinfo.listener?.({ isConnected: false });
    expect(isOnline()).toBe(false);

    netinfo.listener?.({ isConnected: true });
    expect(isOnline()).toBe(true);
    expect(reconnected).toHaveBeenCalledTimes(1);

    unsubscribe();
    netinfo.listener?.({ isConnected: false });
    netinfo.listener?.({ isConnected: true });
    expect(reconnected).toHaveBeenCalledTimes(1);
  });

  it('stays online on a local network without public internet', () => {
    netinfo.listener?.({ isConnected: true, isInternetReachable: false });
    expect(isOnline()).toBe(true);
  });

  it('treats an unknown connection state as online', () => {
    netinfo.listener?.({ isConnected: null });
    expect(isOnline()).toBe(true);
  });

  it('knows mobile data, and asks nobody about it when the phone does not say', async () => {
    expect(await isOnMobileData()).toBe(false);
    netinfo.fetch = async () => ({ type: 'cellular' });
    expect(await isOnMobileData()).toBe(true);
    netinfo.fetch = async () => Promise.reject(new Error('not known'));
    expect(await isOnMobileData()).toBe(false);
  });
});
