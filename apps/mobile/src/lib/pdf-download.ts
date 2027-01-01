import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { api, refreshSessionOnce } from '@/api/client';
import { clientIdentityHeaders } from '@/lib/auth/client-identity';
import { isAuthRefusal, needsFreshToken, safeFileName } from '@/lib/pdf-rules';
import { describeError, serverWords } from '@/lib/errors';
import { PaperError } from '@/lib/kit/hand-over';
import { useAuthStore } from '@/store/authStore';
import { currentAppLockHeader } from '@/store/lockStore';

const inShop = (shopId?: string): Record<string, string> => (shopId ? { 'X-Shop-Id': shopId } : {});

/** Downloads a PDF and opens the share sheet. */
export async function downloadAndSharePdf(url: string, filename: string): Promise<void> {
  const uri = await downloadPdfFile(url, filename);
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available on this device');
  }
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}

/**
 * Downloads a PDF to the phone and answers where it is. The file goes straight to disk, outside the
 * API client, so this does the client's sign-in work itself (mobile P15): the phone's own headers, a
 * refresh first when the access token has (nearly) run out, and one retry after a refresh when the
 * server still refuses the sign-in. `shopId`: that of the document, where the server looks for it only there.
 */
export async function downloadPdfFile(url: string, filename: string, shopId?: string): Promise<string> {
  const baseURL = api.defaults.baseURL ?? '';
  const fullUrl = url.startsWith('http') ? url : `${baseURL}${url}`;
  const destination = new File(Paths.cache, safeFileName(filename));

  const attempt = async () => {
    if (destination.exists) destination.delete();
    const token = useAuthStore.getState().accessToken;
    const headers: Record<string, string> = { ...(await clientIdentityHeaders()), 'X-App-Lock': currentAppLockHeader(), ...inShop(shopId) };
    if (token) headers.Authorization = `Bearer ${token}`;
    return File.downloadFileAsync(fullUrl, destination, { headers });
  };

  if (needsFreshToken(useAuthStore.getState().accessToken)) await refreshSessionOnce().catch(() => null);
  let file: Awaited<ReturnType<typeof attempt>>;
  try {
    file = await attempt();
  } catch (err) {
    try {
      if (!isAuthRefusal(err) || !(await refreshSessionOnce().catch(() => null))) throw err;
      file = await attempt();
    } catch (failed) {
      throw await explain(url, failed, shopId);
    }
  }
  return file.uri;
}

/**
 * A refused download says only its status code. Asking the API client for the same address gets
 * the server's own words (a plan that doesn't include it, a missing permission) to show instead.
 */
async function explain(url: string, original: unknown, shopId?: string): Promise<Error> {
  try {
    await api.get(url, { responseType: 'arraybuffer', headers: inShop(shopId) });
  } catch (err) {
    const { message, status } = describeError(err, 'Could not download the PDF.');
    return new PaperError(message, status, serverWords(err) !== undefined);
  }
  return original instanceof Error ? original : new Error('Could not download the PDF.');
}
