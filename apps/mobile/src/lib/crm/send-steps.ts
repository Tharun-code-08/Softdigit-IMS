/** The phone's side of lib/crm/steps: where the steps are kept, who sends them, and when. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/api/client';
import { fetchMobileConfig, mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { whenConfirmed } from '@/lib/auth/confirmed';
import { elsewhereRows } from '@/lib/auth/sign-out-rules';
import { crmKeys, UNSENT_KEY } from '@/lib/crm/crm-keys';
import { ownerOf, StepQueue, type NewStep, type Step } from '@/lib/crm/steps';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { queryClient } from '@/lib/query-client';
import { newSaveKey } from '@/lib/save-key';
import { idempotencyHeaders } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';
import { currentChoice } from '@/store/workingShopStore';

/** Shorter than for other requests: what gets no answer is kept and sent again. */
const SEND_MS = 15_000;

export const crmSteps = new StepQueue(AsyncStorage, 'crm-steps-v1', () => void queryClient.invalidateQueries({ queryKey: UNSENT_KEY }));

const signedIn = () => {
  const user = useAuthStore.getState().user;
  return user?.companyId ? { user, companyId: user.companyId, owner: ownerOf(user.id, user.companyId) } : null;
};

/** What this person did in the company that is open. */
export async function unsentSteps(): Promise<Step[]> {
  const now = signedIn();
  return now ? (await crmSteps.list()).filter((row) => row.owner === now.owner) : [];
}

/** How many wait in the other companies of this person. */
export async function stepsElsewhere(): Promise<number> {
  const user = useAuthStore.getState().user;
  return user ? elsewhereRows(await crmSteps.list(), user.id, user.companyId) : 0;
}

/**
 * Whether the CRM is open to this person in the shop they work in. While it is not, nothing is sent: it waits, and is asked about at
 * sign-out. Throws when the settings cannot be read: then nobody knows, and it waits too. `readAfter`: those on the phone count only when they were read
 * after that.
 */
async function isCrmOpen(readAfter: number): Promise<boolean> {
  const user = useAuthStore.getState().user;
  if (!user) return false;
  const choice = currentChoice(user);
  const queryKey = mobileConfigKey(user, choice);
  const kept = queryClient.getQueryState<MobileConfig>(queryKey);
  const settings = (kept && kept.dataUpdatedAt > readAfter ? kept.data : undefined) ?? (await queryClient.fetchQuery<MobileConfig>({ queryKey, queryFn: () => fetchMobileConfig(user, choice), staleTime: 0, retry: false }));
  return settings.modules.crm?.usable !== false;
}

/** One that has waited goes by no settings from before it was done: the CRM can have been switched off since, and a refused step does not go by itself again. */
async function send(row: Step, readAfter = row.savedAt): Promise<unknown> {
  // As the app opens, a role from before says nothing about what they may send now.
  await whenConfirmed();
  // Somebody can be waiting at a form: no longer than for the step itself.
  const tooLate = new Promise<boolean>((end) => setTimeout(() => end(false), SEND_MS));
  const isOpen = await Promise.race([isCrmOpen(readAfter).catch(() => false), tooLate]);
  // Last, as they can change while the others are waited for, or while the ones before were on their way.
  if (signedIn()?.owner !== row.owner) throw new NotSentError('Another company is open now.');
  if (!isOpen) throw new NotSentError('The CRM is not open to you now.');
  const headers = idempotencyHeaders(row.id);
  return unwrapData((await api.request({ method: row.method, url: row.path, data: row.body, headers, timeout: SEND_MS })).data);
}

/** Sends what waits in the company that is open. Throws when it is not known whether it may go, such as without a connection: for whoever has pressed a button. */
export async function syncCrmSteps(): Promise<void> {
  await whenConfirmed();
  const now = signedIn();
  if (!now || !(await unsentSteps()).some((row) => row.state === 'pending')) return;
  // As the server has them now, whatever is on the phone.
  if (!(await isCrmOpen(Infinity))) return;
  const done = await crmSteps.sync((row) => row.owner === now.owner, send);
  if (done > 0) void queryClient.invalidateQueries({ queryKey: crmKeys.all });
}

export async function sendStepAgain(id: string): Promise<void> {
  await crmSteps.sendAgain(id);
  await syncCrmSteps();
}

/**
 * Does one step: at once when there is a connection, and otherwise later. A refusal is thrown, and nothing is kept then. The
 * call says when it was made, as it can reach the server hours later.
 */
export async function takeStep<T>(step: NewStep): Promise<{ sent: true; answer: T } | { sent: false }> {
  const now = signedIn();
  if (!now) throw new NotSentError('Sign in again.');
  const row: Step = { ...step, id: newSaveKey(), owner: now.owner, companyId: now.companyId, savedAt: Date.now(), state: 'pending' };
  // The ones that waited go first. Its own refusal loses nothing, as the form still has what was typed: the settings of the shop on the phone do for it.
  const sendNow = (one: Step) => send(one, one.id === row.id ? 0 : undefined);
  const ended = await crmSteps.take(row, (one) => one.owner === now.owner, isOnline() ? sendNow : null);
  return ended as { sent: true; answer: T } | { sent: false };
}
