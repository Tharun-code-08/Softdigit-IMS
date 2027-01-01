/**
 * Two-step set-up in the phone app (mobile roadmap P12). The server makes the authenticator key
 * and checks the codes; "new backup codes" and "turn off" also need "Confirm it's you" (P10).
 */
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';

export type TwoStepSetup = { challengeToken: string; otpAuthUrl: string; manualCode: string; qrCodeDataUrl: string | null };
export async function startTwoStepSetup(): Promise<TwoStepSetup> {
  const res = await api.post('/auth/mfa/settings/enroll/start');
  const d = unwrapData<Partial<TwoStepSetup>>(res.data);
  if (!d?.challengeToken || !d.manualCode || !d.otpAuthUrl) throw new Error('Unexpected response');
  return { challengeToken: d.challengeToken, otpAuthUrl: d.otpAuthUrl, manualCode: d.manualCode, qrCodeDataUrl: d.qrCodeDataUrl ?? null };
}

export async function confirmTwoStepSetup(challengeToken: string, code: string): Promise<string[]> {
  const res = await api.post('/auth/mfa/settings/enroll/verify', { token: challengeToken, code });
  return unwrapData<{ backupCodes?: string[] }>(res.data)?.backupCodes ?? [];
}

export async function newBackupCodes(code: string): Promise<string[]> {
  const res = await api.post('/auth/mfa/settings/backup-codes/regenerate', { code });
  return unwrapData<{ backupCodes?: string[] }>(res.data)?.backupCodes ?? [];
}

export async function turnOffTwoStep(code: string): Promise<void> {
  // The screen asks for the code of the app: without the word, the server reads it as the account's main way.
  await api.post('/auth/mfa/settings/disable', { code, method: 'totp' });
}
