import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { hrCodeTaken } from '@/lib/hr/hr-code';
import { describeDoor, doorNews, readHrAccess, setDoor, useHrDoor, type HrAccess, type HrCodeChannel, type HrCodeMethod } from '@/lib/hr/hr-door';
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

/** After a step that changes how somebody confirms a sign-in: HR can be open behind the page, or closed until this very step. Nothing is asked where HR never was. */
export function askHrAnew(): void {
  if (useHrDoor.getState().access) void askHrAccess().catch(() => undefined);
}

export type HrCodeSent = { phone: string; channel: HrCodeChannel; testCode: string | null };
/** Sends a code to the mobile of the account. */
export const sendHrCode = async (channel: HrCodeChannel): Promise<HrCodeSent> => unwrapData<HrCodeSent>((await api.post('/auth/hr-access/code', { channel })).data);

/** The server takes the code, and every step that waited for one goes on. It counts for five minutes. */
export async function confirmHrCode(code: string, method: HrCodeMethod): Promise<void> {
  const whose = hrIdentity(useAuthStore.getState().user);
  const codeUntil = await takeCode(code, method);
  if (hrIdentity(useAuthStore.getState().user) !== whose) return;
  setDoor({ state: 'OPEN', codeUntil });
  hrCodeTaken();
}

/** Until when it counts. A code works once, so after a lost answer the server is asked whether it has taken this one. */
async function takeCode(code: string, method: HrCodeMethod): Promise<string | null> {
  try {
    const answer = unwrapData<{ codeUntil?: string | null } | null>((await api.post('/auth/hr-access/confirm', { code, method })).data);
    return answer?.codeUntil ?? null;
  } catch (error) {
    const codeUntil = describeError(error).noAnswer ? (await askHrAccess().catch(() => null))?.codeUntil : null;
    if (!codeUntil) throw error;
    return codeUntil;
  }
}
