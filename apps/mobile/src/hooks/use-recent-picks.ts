import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { readPicks, recentKey, withoutPick, withPick, type RecentPick } from '@/lib/recent-picks';
import { useAuthStore } from '@/store/authStore';

/** The last few that this person has picked of `what`, such as 'customer'. Null: nothing is kept and none are offered. */
export function useRecentPicks(what: string | null): { picks: RecentPick[]; remember: (pick: RecentPick) => void; forget: (id: string) => void } {
  const user = useAuthStore((s) => s.user);
  const key = what === null ? null : recentKey(what, user);
  const [picks, setPicks] = useState<RecentPick[]>([]);
  useEffect(() => {
    let isOver = false;
    setPicks([]);
    if (key) void AsyncStorage.getItem(key).catch(() => null).then((raw) => (isOver ? undefined : setPicks(readPicks(raw))));
    return () => {
      isOver = true;
    };
  }, [key]);

  /** Read anew before it is written: another form may have added one. */
  const change = useCallback(async (next: (kept: RecentPick[]) => RecentPick[]) => {
    if (!key) return;
    const kept = next(readPicks(await AsyncStorage.getItem(key).catch(() => null)));
    setPicks(kept);
    await AsyncStorage.setItem(key, JSON.stringify(kept)).catch(() => undefined);
  }, [key]);
  return {
    picks,
    remember: (pick) => void change((kept) => withPick(kept, pick)),
    forget: (id) => void change((kept) => withoutPick(kept, id)),
  };
}
