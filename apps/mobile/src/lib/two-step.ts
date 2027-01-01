/**
 * Two-step set-up in the phone app (mobile roadmap P12): one function for each route. The server makes the authenticator key,
 * sends the codes and checks them. New backup codes, dropping a way and turning it off also need "Confirm it's you" (P10),
 * which the request client asks for by itself. No code, number or key is kept or logged here.
 */
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import type { CodeChannel, CodeMethod } from '@/lib/one-time-code';
import { readTwoStep, type TwoStepProof, type TwoStepStatus } from '@/lib/two-step-rules';

const PATH = '/auth/mfa/settings';
const post = async <T>(path: string, body?: object): Promise<Partial<T> | null> => unwrapData<Partial<T> | null>((await api.post(`${PATH}${path}`, body)).data);

export async function getTwoStepStatus(): Promise<TwoStepStatus> {
  const status = readTwoStep(unwrapData((await api.get('/auth/mfa/status')).data));
  if (!status) throw new Error('Could not load two-step verification. Try again.');
  return status;
}

/** Null when a way was added beside another one: the person keeps the backup codes they have. */
const codesOf = (answer: { backupCodes?: string[] | null } | null): string[] | null => answer?.backupCodes ?? null;

export type CodeSent = { phone: string; channel: CodeChannel; testCode: string | null };
const sentOf = (answer: Partial<CodeSent> | null, asked: CodeChannel): CodeSent => ({ phone: answer?.phone ?? 'your mobile', channel: answer?.channel ?? asked, testCode: answer?.testCode ?? null });

/** A code to the number on the account, which then proves the person for a change. */
export const sendProofCode = async (channel: CodeChannel): Promise<CodeSent> => sentOf(await post<CodeSent>('/code', { channel }), channel);

export type MobileCodesStarted = CodeSent & { token: string; channels: Record<CodeChannel, boolean> };
/** `phone` is left out for the number on the account. `proof` once two-step is on; it works for this one request. */
export async function startMobileCodes({ phone, channel, proof }: { phone?: string; channel: CodeChannel; proof?: TwoStepProof }): Promise<MobileCodesStarted> {
  const answer = await post<MobileCodesStarted>('/phone/start', { phone, channel, currentCode: proof?.code, currentMethod: proof?.method });
  if (!answer?.token) throw new Error('Unexpected response');
  return { ...sentOf(answer, channel), token: answer.token, channels: { sms: answer.channels?.sms === true, whatsapp: answer.channels?.whatsapp === true } };
}

/** `phone` again as it was sent at the start: the token stands for that number only. */
export async function sendMobileCodeAgain({ token, phone, channel }: { token: string; phone?: string; channel: CodeChannel }): Promise<Pick<CodeSent, 'phone' | 'channel'>> {
  const sent = sentOf(await post<CodeSent>('/phone/resend', { token, phone, channel }), channel);
  // The answer names no test code: the one from the start still holds.
  return { phone: sent.phone, channel: sent.channel };
}

export const confirmMobileCodes = async ({ token, phone, code }: { token: string; phone?: string; code: string }): Promise<string[] | null> =>
  codesOf(await post<{ backupCodes: string[] | null }>('/phone/verify', { token, phone, code }));

export type AppSetupStarted = { challengeToken: string; otpAuthUrl: string; manualCode: string; qrCodeDataUrl: string | null };
/** `proofCode`: from the mobile, when the app is added beside mobile codes. */
export async function startAppSetup(proofCode?: string): Promise<AppSetupStarted> {
  const answer = await post<AppSetupStarted>('/enroll/start', { currentCode: proofCode });
  if (!answer?.challengeToken || !answer.manualCode || !answer.otpAuthUrl) throw new Error('Unexpected response');
  return { challengeToken: answer.challengeToken, otpAuthUrl: answer.otpAuthUrl, manualCode: answer.manualCode, qrCodeDataUrl: answer.qrCodeDataUrl ?? null };
}

export const confirmAppSetup = async (challengeToken: string, code: string): Promise<string[] | null> =>
  codesOf(await post<{ backupCodes: string[] | null }>('/enroll/verify', { token: challengeToken, code }));

export const newBackupCodes = async ({ code, method }: TwoStepProof): Promise<string[] | null> => codesOf(await post<{ backupCodes: string[] }>('/backup-codes/regenerate', { code, method }));

export async function removeTwoStepWay(remove: CodeMethod, { code, method }: TwoStepProof): Promise<null> {
  await post('/method/remove', { remove, code, method });
  return null;
}

export async function turnOffTwoStep({ code, method }: TwoStepProof): Promise<null> {
  await post('/disable', { code, method });
  return null;
}
