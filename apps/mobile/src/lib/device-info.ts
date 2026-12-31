import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { api } from '@/api/client';
import { appVersion } from '@/lib/app-info';
import { deviceRegistrationBody } from '@/lib/device-registration';
import { unwrapData } from '@/lib/envelope';
import { getDeviceId } from '@/lib/device-id';
import { useAuthStore } from '@/store/authStore';

export { getDeviceId } from '@/lib/device-id';

export type RegisteredDevice = {
  id: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  osVersion: string;
  lastLoginAt: string;
  isCurrent: boolean;
};

export async function getDeviceInfo(): Promise<{
  deviceId: string;
  deviceName: string;
  platform: string;
  osVersion: string;
}> {
  const deviceId = await getDeviceId();
  const deviceName = Device.deviceName || 'Unknown Device';
  const platform = Device.osName || 'Unknown';
  const osVersion = Device.osVersion || 'Unknown';

  return {
    deviceId,
    deviceName,
    platform,
    osVersion,
  };
}

/**
 * Tells the server about this phone and the app version on it, with the push token when there is
 * one (a phone that refused notifications is listed too).
 */
export async function registerDevice(pushToken?: string): Promise<void> {
  try {
    const { deviceId, deviceName, osVersion } = await getDeviceInfo();
    const platform = Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
    await api.post('/devices/register', deviceRegistrationBody({ deviceId, deviceName, platform, osVersion, appVersion: appVersion(), pushToken }));
  } catch {
    // Not worth interrupting the person: it is sent again the next time the app opens.
  }
}

/** Throws when the list cannot be loaded, so callers can tell a failure from "no devices". */
export async function getActiveDevices(): Promise<RegisteredDevice[]> {
  const currentDeviceId = await getDeviceId();
  const res = await api.get('/devices');
  const payload = unwrapData<{ devices?: unknown[] } | unknown[]>(res.data);
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { devices?: unknown[] })?.devices)
      ? (payload as { devices: unknown[] }).devices
      : [];
  return (rows as Record<string, unknown>[]).map((d) => ({
    id: String(d.id ?? d.deviceId ?? ''),
    deviceId: String(d.deviceId ?? ''),
    deviceName: String(d.deviceName ?? 'Unknown Device'),
    platform: String(d.platform ?? 'Unknown'),
    osVersion: String(d.osVersion ?? ''),
    lastLoginAt: String(d.lastActiveAt ?? d.updatedAt ?? d.createdAt ?? ''),
    isCurrent: d.deviceId === currentDeviceId,
  }));
}

export async function revokeDevice(deviceId: string): Promise<void> {
  // Nothing about a failure is logged here: the error object carries the request with its sign-in token.
  await api.delete(`/devices/${deviceId}`, { data: { deviceId } });
}

/** Session id (`sid`) carried in this device's refresh token, or null. */
export function currentSessionId(): string | null {
  const token = useAuthStore.getState().refreshToken;
  const part = token?.split('.')[1];
  if (!part || typeof atob !== 'function') return null;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const sid = (JSON.parse(json) as { sid?: unknown }).sid;
    return typeof sid === 'string' ? sid : null;
  } catch {
    return null;
  }
}

/**
 * Signs out every other device: revokes all of this user's login sessions
 * except the current one, and removes the other devices' push registrations.
 */
export async function logoutAllDevices(): Promise<void> {
  const currentSid = currentSessionId();
  if (!currentSid) {
    throw new Error('Could not identify this device\'s session. Sign in again and retry.');
  }
  const res = await api.get('/auth/sessions');
  const payload = unwrapData<{ sessions?: Array<{ id: string }> }>(res.data);
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  await Promise.all(
    sessions.filter((s) => s.id !== currentSid).map((s) => api.delete(`/auth/sessions/${s.id}`)),
  );

  const currentDeviceId = await getDeviceId();
  const devices = await getActiveDevices();
  await Promise.all(
    devices
      .filter((d) => d.deviceId && d.deviceId !== currentDeviceId)
      .map((d) => api.delete(`/devices/${d.deviceId}`, { data: { deviceId: d.deviceId } })),
  );
}

/** Stops push notifications for this account on this device (used at sign-out). */
export async function unregisterCurrentDevice(): Promise<void> {
  try {
    const deviceId = await getDeviceId();
    await api.delete(`/devices/${deviceId}`, { data: { deviceId } });
  } catch {
    // Sign-out must not depend on this succeeding.
  }
}
