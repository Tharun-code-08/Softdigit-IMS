import { Platform } from 'react-native';
import { api } from '@/api/client';
import { nativeVersion } from '@/lib/app-info';
import { readVersionAnswer } from '@/lib/app-version';
import { unwrapData } from '@/lib/envelope';
import { useAppGateStore } from '@/store/appGateStore';

/**
 * Asks the server which versions it still serves and what is switched off (public, so also before
 * sign-in). A call that fails changes nothing: it never blocks the app.
 */
export async function checkMinimumVersion(): Promise<void> {
  try {
    const res = await api.get('/app/minimum-version', { headers: { 'Cache-Control': 'no-cache' }, timeout: 10_000 });
    const answer = readVersionAnswer(unwrapData(res.data), Platform.OS);
    if (answer) useAppGateStore.getState().checked(answer, nativeVersion());
  } catch {
    // Offline or a server fault: the app carries on as it was.
  }
}
