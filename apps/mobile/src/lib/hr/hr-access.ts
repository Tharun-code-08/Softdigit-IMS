import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { describeDoor, doorNews, readHrAccess, setDoor, type HrAccess } from '@/lib/hr/hr-door';
import { hrIdentity } from '@/lib/hr/who';
import { useAuthStore } from '@/store/authStore';

const NOT_ON_THE_PHONE: HrAccess = { applies: true, state: 'WEBSITE_ONLY', codeUntil: null, twoStep: null };

async function fetchHrAccess(): Promise<HrAccess> {
  try {
    const answer = readHrAccess(unwrapData((await api.get('/auth/hr-access')).data));
    if (answer) return answer;
  } catch (error) {
    // A server that does not know the address has no HR for this app.
    if (describeError(error).status === 404) return NOT_ON_THE_PHONE;
    throw error;
  }
  throw new Error('Could not open HR. Try again.');
}

/** Asks how HR stands for this sign-in, and notes it for the pages (lib/hr/hr-door). */
export async function askHrAccess(): Promise<HrAccess> {
  const before = doorNews();
  const whose = hrIdentity(useAuthStore.getState().user);
  const answer = await fetchHrAccess();
  // Another person, workspace or role by now: its own answer may be here already, and this one says nothing about it.
  if (hrIdentity(useAuthStore.getState().user) !== whose) return answer;
  // Something newer is known by now, such as a refusal in the meantime.
  if (doorNews() === before) setDoor(answer);
  else describeDoor(answer);
  return answer;
}
