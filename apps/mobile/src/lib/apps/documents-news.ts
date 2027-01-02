import * as SecureStore from 'expo-secure-store';
import { getLastApp } from '@/lib/apps/last-app';

/**
 * The tab "Transactions" of earlier versions is "Documents" now, and new documents come from the "+". Whoever had such a version on this phone is told
 * once. `hasPlus`: not everybody can make something. Tested in documents-news.test.ts.
 */
export const documentsNews = (hasPlus: boolean): string => `Transactions is now Documents.${hasPlus ? ' Tap + to make something new.' : ''}`;

const KEY = 'phone_documents_tab';
/** What `noteDocumentsNews` is still writing down. */
let noting: Promise<void> = Promise.resolve();

async function note(userId: string): Promise<void> {
  try {
    // Every version has kept the app that was used last, so without one this phone has had no other version of it.
    const hadEarlier = (await getLastApp(userId)) !== null;
    if ((await SecureStore.getItemAsync(KEY)) === null) await SecureStore.setItemAsync(KEY, hadEarlier ? 'due' : 'told');
  } catch {
    // Then it is not told.
  }
}

/** As the app opens, before this version keeps which app is used. */
export function noteDocumentsNews(userId: string): Promise<void> {
  noting = note(userId);
  return noting;
}

/** Whether it is to be told now. It counts as told from then on. */
export async function takeDocumentsNews(): Promise<boolean> {
  await noting;
  try {
    if ((await SecureStore.getItemAsync(KEY)) !== 'due') return false;
    await SecureStore.setItemAsync(KEY, 'told');
    return true;
  } catch {
    return false;
  }
}
