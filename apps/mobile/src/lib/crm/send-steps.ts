/** The phone's side of lib/crm/steps: where the steps are kept, who sends them, and when. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/api/client';
import type { MobileConfig } from '@/hooks/use-mobile-config';
import { crmKeys, UNSENT_KEY } from '@/lib/crm/crm-keys';
import { ownerOf, StepQueue, type NewStep, type Step } from '@/lib/crm/steps';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { queryClient } from '@/lib/query-client';
import { newSaveKey } from '@/lib/save-key';
import { idempotencyHeaders } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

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

async function send(row: Step): Promise<unknown> {
  // Somebody else signed in, or another company was opened, while the ones before were on their way.
  if (signedIn()?.owner !== row.owner) throw new NotSentError('Another company is open now.');
  const headers = idempotencyHeaders(row.id);
  return unwrapData((await api.request({ method: row.method, url: row.path, data: row.body, headers, timeout: SEND_MS })).data);
}

/** With the CRM switched off nothing is sent: it waits, and is asked about at sign-out. Not known yet: the server decides. */
function isOff(): boolean {
  const user = useAuthStore.getState().user;
  const config = queryClient.getQueryData<MobileConfig>(['mobile-config', user?.id, user?.shopId]);
  return config?.modules?.crm?.usable === false;
}

export async function syncCrmSteps(): Promise<void> {
  const now = signedIn();
  if (!now || isOff() || !(await unsentSteps()).some((row) => row.state === 'pending')) return;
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
  const ended = await crmSteps.take(row, (one) => one.owner === now.owner, isOnline() ? send : null);
  return ended as { sent: true; answer: T } | { sent: false };
}
