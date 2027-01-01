import { useEffect } from 'react';
import { showToast } from '@/components/Toast';
import { whenUnlocked } from '@/lib/auth/lock-wait';
import { watchChosenShop } from '@/lib/working-shop-move';

/** Long enough to read both sentences. */
const READ_MS = 5000;

/** While somebody is signed in: when the shop they have chosen is no longer theirs, they go on in their home shop, and are told. */
export function useKeptShop(): void {
  useEffect(() => watchChosenShop((words) => void whenUnlocked().then((isOpen) => (isOpen ? showToast(words, 'info', READ_MS) : undefined))), []);
}
