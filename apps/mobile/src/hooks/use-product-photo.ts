import { useState } from 'react';
import { api } from '@/api/client';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { refreshProducts } from '@/hooks/use-products';
import type { LocalPhoto } from '@/lib/chat-photos';
import { describeError, NotSentError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { pickPhotos } from '@/lib/pick-photos';
import { MAX_PRODUCT_PHOTO_BYTES, photoProblem, PRODUCT_PHOTO_TIMEOUT_MS } from '@/lib/product-photo';
import { NOT_SENT_OFFLINE } from '@/lib/save-once';
import { useProductExtrasStore, type WaitingPhoto } from '@/store/productExtrasStore';

/** One photo for a product, from the camera or the gallery, without what the camera wrote beside it. Nothing in it: the person went back. */
export async function askForPhoto(title: string): Promise<{ photo: LocalPhoto | null; problem: string | null }> {
  const from = await chooseAction({ title, icon: 'camera-outline', choices: [{ value: 'camera', label: 'Take a photo' }, { value: 'gallery', label: 'Choose from gallery' }, { value: 'none', label: 'Cancel' }] });
  if (from !== 'camera' && from !== 'gallery') return { photo: null, problem: null };
  const { photos, problem } = await pickPhotos(from, { largest: MAX_PRODUCT_PHOTO_BYTES });
  return { photo: photos[0] ?? null, problem };
}

/**
 * Sends the photo of a product, which takes the place of the one it has. It goes on when the page is left, and the page of the
 * product shows how it stands. Sending it again does no harm.
 */
export async function sendProductPhoto(productId: string, photo: LocalPhoto): Promise<void> {
  const { setPhoto } = useProductExtrasStore.getState();
  setPhoto(productId, { photo, problem: null });
  /** Another one was picked meanwhile, or somebody else has signed in: what this one came to is of no interest any more. */
  const isLatest = () => useProductExtrasStore.getState().photos[productId]?.photo === photo;
  try {
    if (!isOnline()) throw new NotSentError(NOT_SENT_OFFLINE);
    const form = new FormData();
    form.append('image', { uri: photo.uri, name: photo.name, type: photo.type } as unknown as Blob);
    await api.post(`/products/${productId}/image`, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: PRODUCT_PHOTO_TIMEOUT_MS });
    await refreshProducts();
    if (isLatest()) setPhoto(productId, null);
  } catch (error) {
    if (!isLatest()) return;
    setPhoto(productId, { photo, problem: photoProblem(error) });
    // It may have arrived after all.
    void refreshProducts();
  }
}

/** The photo on the page of a product: pick another one, try again, or take it away. */
export function useProductPhoto(productId: string) {
  const waiting: WaitingPhoto | undefined = useProductExtrasStore((state) => state.photos[productId]);
  const setPhoto = useProductExtrasStore((state) => state.setPhoto);
  const [isPicking, setPicking] = useState(false);
  const [isRemoving, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function pick(title: string): Promise<void> {
    setProblem(null);
    setPicking(true);
    const picked = await askForPhoto(title);
    setPicking(false);
    setProblem(picked.problem);
    if (picked.photo) void sendProductPhoto(productId, picked.photo);
  }

  async function remove(): Promise<void> {
    const isSure = await confirmAction({ title: 'Remove the photo?', message: 'The product then shows the picture of its category.', confirmLabel: 'Remove', tone: 'danger', icon: 'trash-outline' });
    if (!isSure) return;
    setProblem(null);
    setRemoving(true);
    try {
      if (!isOnline()) throw new NotSentError(NOT_SENT_OFFLINE);
      await api.delete(`/products/${productId}/image`);
      await refreshProducts();
      showToast('Photo removed');
    } catch (error) {
      setProblem(describeError(error, 'Could not remove the photo. Try again.').message);
    } finally {
      setRemoving(false);
    }
  }

  return {
    /** A photo that has not arrived yet. */
    waiting: waiting ?? null,
    isSending: waiting !== undefined && waiting.problem === null,
    isBusy: isPicking || isRemoving || (waiting !== undefined && waiting.problem === null),
    problem: waiting?.problem ?? problem,
    pick,
    remove,
    sendAgain: () => (waiting ? void sendProductPhoto(productId, waiting.photo) : undefined),
    giveUp: () => setPhoto(productId, null),
  };
}
