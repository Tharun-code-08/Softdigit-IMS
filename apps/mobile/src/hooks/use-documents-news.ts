import { useEffect, useRef } from 'react';
import { showToast } from '@/components/Toast';
import { documentsNews, noteDocumentsNews, takeDocumentsNews } from '@/lib/apps/documents-news';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

/** Long enough to find the "+" meanwhile. */
const SHOWN_MS = 7000;

/** Looks whether this phone had an earlier version of the app (lib/apps/documents-news). */
export function useNoteDocumentsNews(): void {
  const userId = useAuthStore((state) => state.user?.id);
  useEffect(() => {
    if (userId) void noteDocumentsNews(userId);
  }, [userId]);
}

/** Says once, over the tabs of Inventory, where "Transactions" has gone. `hasDocuments`, `hasPlus`: this person has that tab, and the "+". */
export function useDocumentsNews({ hasDocuments, hasPlus }: { hasDocuments: boolean; hasPlus: boolean }): void {
  const latest = useRef(hasPlus);
  latest.current = hasPlus;
  const isLocked = useLockStore(lockShowing);
  const isReady = useLockStore((state) => state.ready);
  useEffect(() => {
    if (!hasDocuments || !isReady || isLocked) return;
    void takeDocumentsNews().then((isDue) => (isDue ? showToast(documentsNews(latest.current), 'info', SHOWN_MS) : undefined));
  }, [hasDocuments, isReady, isLocked]);
}
