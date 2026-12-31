import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { getDeviceId } from '@/lib/device-id';
import { appVersion } from '@/lib/app-info';
import { buildClientHeaders, CLIENT_CAPABILITIES } from '@/lib/auth/client-headers';

let cached: Record<string, string> | null = null;

/** The phone-app headers for this install (device id from SecureStore, device name, build). */
export async function clientIdentityHeaders(): Promise<Record<string, string>> {
  if (cached) return cached;
  const deviceId = await getDeviceId();
  cached = buildClientHeaders({
    deviceId,
    deviceName: Device.deviceName,
    capabilities: CLIENT_CAPABILITIES,
    appVersion: appVersion(),
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
  });
  return cached;
}
