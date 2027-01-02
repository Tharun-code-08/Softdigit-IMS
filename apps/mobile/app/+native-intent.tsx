import { linkStep } from '@/lib/system-path';
import { useArrivalStore } from '@/store/arrivalStore';

/** The router asks here about every link that Android hands to the app: the return of the Google sign-in, an invitation, a shortcut, a share. It must not throw. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const step = linkStep(path, initial);
    const { arrived, askFor } = useArrivalStore.getState();
    if (step.isShare) arrived();
    if (step.page) askFor(step.page);
    return step.path;
  } catch {
    return path;
  }
}
