import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { parkedForms, parkSale } from '@/lib/pos/parked';
import { workStorage } from '@/lib/room';
import type { SaveRecord } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

/** The unconfirmed sales this person set aside on this phone (lib/pos/parked). */
export function useParkedSales() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const [forms, setForms] = useState<string[]>([]);

  const reload = useCallback(async () => {
    try {
      setForms(parkedForms(await AsyncStorage.getAllKeys(), companyId, userId));
    } catch {
      // Storage cannot be listed: what is shown stays.
    }
  }, [companyId, userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const park = useCallback(
    async <B,>(record: SaveRecord<B>): Promise<boolean> => {
      const kept = await parkSale(workStorage, companyId, userId, record);
      if (kept) await reload();
      return kept;
    },
    [companyId, userId, reload],
  );

  return { forms, reload, park };
}
