import { mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { ownerOf } from '@/lib/auth/session-rules';
import { countSheets } from '@/lib/count-store';
import { queryClient } from '@/lib/query-client';
import { workCopy } from '@/lib/work-copy-store';
import { afterLostShop, type ShopChoice } from '@/lib/working-shop';
import { keepWorkingShop } from '@/lib/working-shop-storage';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { currentChoice } from '@/store/workingShopStore';

/** What becomes of the answers on the phone when somebody goes on in another shop. Tested in working-shop-move.test.ts. */

/**
 * The settings hang on the shop, and without any the pages close and a server counts as an old one. So the newest that the phone has of this
 * person stand in for a shop whose own were never read, until they are: also without a signal. They count as the oldest there are, so that they are
 * read anew at once, and that nothing takes them for the settings of this shop meanwhile (`rulesToSaveUnder`, lib/offline-queue).
 */
function lendSettings(user: AuthUser, choice: ShopChoice | null): void {
  const key = mobileConfigKey(user, choice);
  if (queryClient.getQueryData<MobileConfig>(key) !== undefined) return;
  const [kind, person] = key;
  const [newest] = queryClient.getQueryCache().findAll({ queryKey: [kind, person] })
    .filter(({ state }) => state.data !== undefined)
    .sort((one, other) => other.state.dataUpdatedAt - one.state.dataUpdatedAt);
  if (newest) queryClient.setQueryData<MobileConfig>(key, newest.state.data as MobileConfig, { updatedAt: 0 });
}

/** By then the pages are drawn for the new shop. */
const DRAWN_MS = 50;

/** Goes on in this shop: what is on the screen is read anew for it. */
export function moveToShop(user: AuthUser, choice: ShopChoice): void {
  // What is on its way was asked about the shop before. Tried once more it would be answered about the new one, and be put down under the old name.
  void queryClient.cancelQueries();
  lendSettings(user, choice);
  void keepWorkingShop(user, choice);
  // Not at once: until the pages are drawn anew, they ask under the names of the shop before.
  setTimeout(() => void queryClient.invalidateQueries(), DRAWN_MS);
}

/**
 * Looks now, and whenever the sign-in is renewed, whether the chosen shop is still theirs. `say` gets the words when it is not. Somebody who has chosen none goes
 * along with their home shop: when that is another one, its settings are lent too, so that the page that is open stays. Answers how to stop.
 */
export function watchChosenShop(say: (words: string) => void): () => void {
  const look = (user: AuthUser | null) => {
    const lost = afterLostShop(user, currentChoice(user));
    if (!user || !lost) return;
    // It has the orders, the stock and the counts of that shop too.
    void workCopy.forget();
    void countSheets.forget();
    moveToShop(user, lost.choice);
    say(lost.words);
  };
  look(useAuthStore.getState().user);
  return useAuthStore.subscribe((now, before) => {
    if (now.user === before.user) return;
    if (now.user && ownerOf(now.user) === ownerOf(before.user)) lendSettings(now.user, currentChoice(now.user));
    look(now.user);
  });
}
