import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));

import { confirmAppSetup, confirmMobileCodes, getTwoStepStatus, newBackupCodes, removeTwoStepWay, sendMobileCodeAgain, sendProofCode, startAppSetup, startMobileCodes, turnOffTwoStep } from './two-step';

const answers = (data: unknown) => api.post.mockResolvedValue({ data: { success: true, data } });
/** As it goes out: what is undefined is left out. */
const sent = () => {
  const [path, body] = api.post.mock.calls.at(-1)!;
  return [path, JSON.parse(JSON.stringify(body))];
};

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
});

it('reads how two-step stands, and takes no other answer for it', async () => {
  api.get.mockResolvedValueOnce({ data: { data: { enabled: true, method: 'sms', mobile: true, app: false, phone: '+91••••••3210', channels: { sms: true, whatsapp: false } } } });
  expect(await getTwoStepStatus()).toMatchObject({ enabled: true, mobile: true, app: false });
  expect(api.get).toHaveBeenCalledWith('/auth/mfa/status');
  api.get.mockResolvedValueOnce({ data: { data: { ok: true } } });
  await expect(getTwoStepStatus()).rejects.toThrow('Could not load');
});

describe('codes to a mobile', () => {
  it('start with the number on the account, or with another one and a code that proves the person', async () => {
    answers({ token: 't1', phone: '+91••••••3210', channel: 'sms', channels: { sms: true, whatsapp: true }, testCode: null });
    expect(await startMobileCodes({ channel: 'sms' })).toEqual({ token: 't1', phone: '+91••••••3210', channel: 'sms', channels: { sms: true, whatsapp: true }, testCode: null });
    expect(sent()).toEqual(['/auth/mfa/settings/phone/start', { channel: 'sms' }]);
    await startMobileCodes({ phone: '9876543210', channel: 'whatsapp', proof: { code: '123456', method: 'totp' } });
    expect(sent()).toEqual(['/auth/mfa/settings/phone/start', { phone: '9876543210', channel: 'whatsapp', currentCode: '123456', currentMethod: 'totp' }]);
    answers({});
    await expect(startMobileCodes({ channel: 'sms' })).rejects.toThrow();
  });

  it('name the same number again, as the token stands for it only', async () => {
    answers({ phone: '+91••••••3210', channel: 'whatsapp' });
    expect(await sendMobileCodeAgain({ token: 't1', phone: '9876543210', channel: 'whatsapp' })).toEqual({ phone: '+91••••••3210', channel: 'whatsapp' });
    expect(sent()).toEqual(['/auth/mfa/settings/phone/resend', { token: 't1', phone: '9876543210', channel: 'whatsapp' }]);
    await confirmMobileCodes({ token: 't1', phone: '9876543210', code: '123456' });
    expect(sent()).toEqual(['/auth/mfa/settings/phone/verify', { token: 't1', phone: '9876543210', code: '123456' }]);
  });
});

it('an app beside mobile codes starts with a code from the mobile, the first one without', async () => {
  answers({ challengeToken: 't2', otpAuthUrl: 'otpauth://totp/x', manualCode: 'ABCD' });
  expect(await startAppSetup()).toEqual({ challengeToken: 't2', otpAuthUrl: 'otpauth://totp/x', manualCode: 'ABCD', qrCodeDataUrl: null });
  expect(sent()).toEqual(['/auth/mfa/settings/enroll/start', {}]);
  await startAppSetup('123456');
  expect(sent()).toEqual(['/auth/mfa/settings/enroll/start', { currentCode: '123456' }]);
});

it('tells new backup codes from none, which means that the old ones stay', async () => {
  answers({ backupCodes: ['aaaa-bbbb'] });
  expect(await confirmAppSetup('t2', '123456')).toEqual(['aaaa-bbbb']);
  answers({ backupCodes: null });
  expect(await confirmAppSetup('t2', '123456')).toBeNull();
  expect(await confirmMobileCodes({ token: 't1', code: '123456' })).toBeNull();
});

it('a change names the way of its code only when it is given one', async () => {
  answers({ backupCodes: ['aaaa-bbbb'], phone: '+91••••••3210', channel: 'sms' });
  await sendProofCode('sms');
  expect(sent()).toEqual(['/auth/mfa/settings/code', { channel: 'sms' }]);
  await newBackupCodes({ code: '123456' });
  expect(sent()).toEqual(['/auth/mfa/settings/backup-codes/regenerate', { code: '123456' }]);
  await turnOffTwoStep({ code: '123456', method: undefined });
  expect(sent()).toEqual(['/auth/mfa/settings/disable', { code: '123456' }]);
  await turnOffTwoStep({ code: '123456', method: 'sms' });
  expect(sent()).toEqual(['/auth/mfa/settings/disable', { code: '123456', method: 'sms' }]);
  await removeTwoStepWay('totp', { code: '123456', method: 'totp' });
  expect(sent()).toEqual(['/auth/mfa/settings/method/remove', { remove: 'totp', code: '123456', method: 'totp' }]);
});
