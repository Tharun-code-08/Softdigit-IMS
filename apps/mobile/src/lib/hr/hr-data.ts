import { useHrDoor } from '@/lib/hr/hr-door';
import { hrAccessKeys, hrKeys } from '@/lib/hr/hr-keys';
import { HR_RIGHTS, holdsHrRight } from '@/lib/hr/hr-rights';
import { hrIdentity } from '@/lib/hr/who';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/store/authStore';

/** Takes everything HR has loaded out of the memory. The pages that show it go first. */
export function forgetHrData(): void {
  queryClient.removeQueries({ queryKey: hrKeys.all });
}
/** The same while HR stays open: a page that is still there is told, and reads again what the person may see now. */
function readHrAnew(): void {
  void queryClient.resetQueries({ queryKey: hrKeys.all });
}

// Also when a renewed sign-in says that the person no longer works for HR, or is in another workspace: signing out and
// switching clear everything anyway. And with a right that is gone goes what was read with it.
useAuthStore.subscribe((now, before) => {
  if (hrIdentity(now.user) !== hrIdentity(before.user)) {
    forgetHrData();
    queryClient.removeQueries({ queryKey: hrAccessKeys.all });
  } else if (HR_RIGHTS.some((right) => holdsHrRight(before.user, right) && !holdsHrRight(now.user, right))) readHrAnew();
});

// Once a company has somebody for HR, an Admin no longer sees what is for the Owner and HR.
useHrDoor.subscribe(({ access: now }, { access: before }) => {
  if (before?.can?.changePeople === true && now?.can?.changePeople === false) readHrAnew();
});
