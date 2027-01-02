import { useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { useMayOpen } from '@/hooks/use-apps';
import { useInFront } from '@/hooks/use-in-front';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import type { JobApp } from '@/lib/apps/jobs';
import { formOf, leftOffIn, shownLeftOff, type LeftOff, type Person } from '@/lib/home/left-off';
import { leftOffKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

/** Only the forms of this person are read, and not all that the phone keeps. */
async function readLeftOff(person: Person): Promise<LeftOff[]> {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => formOf(key, person) !== null);
  return leftOffIn(keys.length > 0 ? await AsyncStorage.multiGet(keys) : [], person, Date.now());
}

/** The half-typed forms that stand on the Home of an app. They are read from the phone each time Home comes to the front, and once more when a form has written its last words. */
export function useLeftOff(app: JobApp): LeftOff[] {
  const userId = useAuthStore((state) => state.user?.id);
  const companyId = useAuthStore((state) => state.user?.companyId);
  // A session of an earlier version may not list the companies: not known is not one.
  const isInOneCompany = useAuthStore((state) => state.user?.workspaces?.length === 1);
  const mayOpen = useMayOpen();
  const isReadOnly = useReadOnlyPlan();
  const queryKey = leftOffKeys.of(userId, companyId);
  const { data } = useQuery({
    queryKey,
    queryFn: () => readLeftOff({ id: userId, companyId, isInOneCompany }),
    enabled: !!userId,
    subscribed: useInFront(queryKey),
    staleTime: 0,
    // It is read from the phone, and never from the server.
    networkMode: 'always',
  });
  return useMemo(() => shownLeftOff(data ?? [], app, { mayOpen, isReadOnly }), [data, app, mayOpen, isReadOnly]);
}
