import { hrAccessKeys, hrKeys } from '@/lib/hr/hr-keys';
import { hrIdentity } from '@/lib/hr/who';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/store/authStore';

/** Takes everything HR has loaded out of the memory. The pages that show it go first. */
export function forgetHrData(): void {
  queryClient.removeQueries({ queryKey: hrKeys.all });
}

// Also when a renewed sign-in says that the person no longer works for HR, or is in another workspace: signing out and
// switching clear everything anyway.
useAuthStore.subscribe((now, before) => {
  if (hrIdentity(now.user) === hrIdentity(before.user)) return;
  forgetHrData();
  queryClient.removeQueries({ queryKey: hrAccessKeys.all });
});
