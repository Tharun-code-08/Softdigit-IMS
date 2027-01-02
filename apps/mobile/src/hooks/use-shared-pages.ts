import { useEffect, useRef, useState } from 'react';
import type { LocalPhoto, PhotoLimits } from '@/lib/chat-photos';
import { dropPhotos } from '@/lib/paper-files';
import { newSaveKey } from '@/lib/save-key';
import { dropShare, readShare, sharedNow } from '@/lib/share-in';
import { useArrivalStore } from '@/store/arrivalStore';

/**
 * What was shared, as one paper. `key`: the one it is sent with. `isFromBefore`: it came before this person signed in. `empty`: the page was opened without
 * anything, or is done with it and still open.
 */
export type SharedPaper = { key: string; photos: LocalPhoto[]; problem: string | null; isFromBefore: boolean; empty: 'nothing' | 'over' | null };
const EMPTY = { key: '', photos: [], problem: null, isFromBefore: false };

/**
 * The pictures that were shared with the app, for the one page that shows them (app/(app)/share-in). Null while they are opened. They are read once, and anew
 * only when something else is shared over the open page. Leaving the page forgets them. `hand`: does something with them that they have to outlast, one at
 * a time, and forgets them when it answers true.
 */
export function useSharedPages(limits: PhotoLimits): { paper: SharedPaper | null; hand: (work: () => Promise<boolean>) => Promise<void> } {
  const looks = useArrivalStore((s) => s.looks);
  const [paper, setPaper] = useState<SharedPaper | null>(null);
  const latest = useRef(limits);
  latest.current = limits;
  /** Undefined: nothing was looked at yet. */
  const shown = useRef<string | null | undefined>(undefined);
  const photos = useRef<LocalPhoto[]>([]);
  const isHanding = useRef(false);
  const isClosed = useRef(false);

  useEffect(() => {
    // What is being handed over is still needed. It is looked at again right after that.
    if (isHanding.current) return;
    const id = sharedNow();
    if (id === shown.current || (id === null && shown.current !== undefined)) return;
    shown.current = id;
    if (id === null) {
      setPaper({ ...EMPTY, empty: 'nothing' });
      return;
    }
    setPaper(null);
    const before = photos.current;
    photos.current = [];
    dropPhotos(before);
    void readShare(latest.current).then((found) => {
      // Something else was shared meanwhile, or the page is gone.
      if (isClosed.current || shown.current !== id) {
        // With nothing else there, the copies go too that were not taken.
        if (sharedNow() === null) dropShare();
        else dropPhotos(found.photos);
        return;
      }
      photos.current = found.photos;
      setPaper({ key: newSaveKey(), ...found, isFromBefore: useArrivalStore.getState().before === id, empty: null });
    });
  }, [looks]);

  /** Something newer stays, and is shown next. */
  const forget = useRef(() => {
    if (shown.current && sharedNow() === shown.current) dropShare();
    else dropPhotos(photos.current);
    useArrivalStore.getState().lookAgain();
  }).current;

  useEffect(() => {
    isClosed.current = false;
    useArrivalStore.getState().setShareOpen(true);
    return () => {
      isClosed.current = true;
      useArrivalStore.getState().setShareOpen(false);
      if (!isHanding.current) forget();
    };
  }, [forget]);

  async function hand(work: () => Promise<boolean>): Promise<void> {
    if (isHanding.current) return;
    isHanding.current = true;
    const isDone = await work().catch(() => false);
    isHanding.current = false;
    // A page over this one can have kept it open, such as a form that asks first.
    if (isDone && !isClosed.current) setPaper({ ...EMPTY, empty: 'over' });
    if (isDone || isClosed.current) forget();
    else useArrivalStore.getState().lookAgain();
  }

  return { paper, hand };
}
