import { create } from 'zustand';
import type { LocalPhoto } from '@/lib/chat-photos';
import { useAuthStore } from '@/store/authStore';

/** `problem`: why it has not arrived. Null: it is on its way. */
export type WaitingPhoto = { photo: LocalPhoto; problem: string | null };
/** A scanned code that the new product was to get. `problem`: why it has not. */
export type WaitingCode = { code: string; problem: string };

type ProductExtrasState = {
  /** By the id of the product. */
  photos: Record<string, WaitingPhoto>;
  codes: Record<string, WaitingCode>;
  setPhoto: (productId: string, waiting: WaitingPhoto | null) => void;
  setCode: (productId: string, waiting: WaitingCode | null) => void;
  clear: () => void;
};

function put<T>(all: Record<string, T>, id: string, value: T | null): Record<string, T> {
  const others = Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
  return value === null ? others : { ...others, [id]: value };
}

/**
 * What is sent to a product after the product itself: its photo, and the code it was added for. So neither can make the product a
 * second time, and its page offers again what did not arrive. In memory only: a photo is gone when the app closes.
 */
export const useProductExtrasStore = create<ProductExtrasState>((set) => ({
  photos: {},
  codes: {},
  setPhoto: (productId, waiting) => set((state) => ({ photos: put(state.photos, productId, waiting) })),
  setCode: (productId, waiting) => set((state) => ({ codes: put(state.codes, productId, waiting) })),
  clear: () => set({ photos: {}, codes: {} }),
}));

// It belongs to one person in one company.
useAuthStore.subscribe(({ user }, { user: before }) => {
  if (user?.id !== before?.id || user?.companyId !== before?.companyId) useProductExtrasStore.getState().clear();
});
