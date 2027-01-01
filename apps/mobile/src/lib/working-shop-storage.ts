import AsyncStorage from '@react-native-async-storage/async-storage';
import { readChoice, type ShopChoice } from '@/lib/working-shop';
import type { AuthUser } from '@/store/authStore';
import { choiceOwner, useWorkingShopStore } from '@/store/workingShopStore';

/** A sign-out finds it by the person, who stands last (lib/auth/sign-out-rules). */
const keyOf = (owner: string) => `working-shop:${owner}`;

/**
 * Brings back the shop that this person works in. Before their session appears, as the pages ask the server at once then. A
 * phone that cannot read it opens with the home shop: nobody is kept from signing in over it.
 */
export async function loadWorkingShop(user: Pick<AuthUser, 'id' | 'companyId'>): Promise<void> {
  const owner = choiceOwner(user);
  const raw = await AsyncStorage.getItem(keyOf(owner)).catch(() => null);
  useWorkingShopStore.getState().set(owner, readChoice(raw));
}

export async function keepWorkingShop(user: Pick<AuthUser, 'id' | 'companyId'>, choice: ShopChoice): Promise<void> {
  const owner = choiceOwner(user);
  useWorkingShopStore.getState().set(owner, choice);
  // A full storage: it lasts until the app is closed.
  await AsyncStorage.setItem(keyOf(owner), JSON.stringify(choice)).catch(() => undefined);
}
