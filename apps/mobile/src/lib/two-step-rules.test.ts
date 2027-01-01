import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  afterVerify, backupCodesText, canContinueFromCodes, canTurnOff, endOfLost, groupedKey, hasHappened, isAuthenticatorLink, isSignInRefusal, isSixDigits, lostAnswerText, needsItsNumber, nothingToDo,
  numberToSend, proofMethod, readTwoStep, refusesProof, twoStepMode, twoStepRows, twoStepWords, type TwoStepMode, type TwoStepStatus,
} from './two-step-rules';

const ENROLLED = '2027-01-01T04:30:00.000Z';
const off: TwoStepStatus = { enabled: false, method: null, mobile: false, app: false, phone: null, channels: { sms: true, whatsapp: true }, enrolledAt: null, testCode: null };
const mobileOnly: TwoStepStatus = { ...off, enabled: true, method: 'sms', mobile: true, phone: '+91••••••3210', enrolledAt: ENROLLED };
const appOnly: TwoStepStatus = { ...off, enabled: true, method: 'totp', app: true, enrolledAt: ENROLLED };
const both: TwoStepStatus = { ...mobileOnly, app: true };
const refusal = (status: number, message: string, code?: string) => ({ isAxiosError: true, response: { status, data: { success: false, error: { code, message } } } });

describe('Two-step set-up on the phone (mobile P12)', () => {
  it('opens only the server’s authenticator link', () => {
    expect(isAuthenticatorLink('otpauth://totp/SoftdigitIMS:asha%40example.com?secret=ABC&issuer=SoftdigitIMS')).toBe(true);
    expect(isAuthenticatorLink('https://evil.example')).toBe(false);
    expect(isAuthenticatorLink('otpauth://hotp/x')).toBe(false);
    expect(isAuthenticatorLink(null)).toBe(false);
  });

  it('checks the code and groups the key for typing', () => {
    expect(isSixDigits('123456')).toBe(true);
    expect(isSixDigits('12345')).toBe(false);
    expect(isSixDigits('12345a')).toBe(false);
    expect(groupedKey('JBSWY3DPEHPK3PXPJBSW')).toBe('JBSW Y3DP EHPK 3PXP JBSW');
    expect(groupedKey(' AB CD EF ')).toBe('ABCD EF');
  });

  it('needs the backup codes saved before continuing, and shares them with a note', () => {
    expect(canContinueFromCodes(['a1', 'b2'], false)).toBe(false);
    expect(canContinueFromCodes(['a1', 'b2'], true)).toBe(true);
    expect(canContinueFromCodes([], true)).toBe(false);
    const text = backupCodesText(['aaaa-bbbb', 'cccc-dddd'], 'asha@example.com');
    expect(text).toContain('asha@example.com');
    expect(text.split('\n').slice(-2)).toEqual(['aaaa-bbbb', 'cccc-dddd']);
    // An account made with a number, whose codes may come from no app.
    expect(backupCodesText(['aaaa-bbbb'], null)).not.toMatch(/null|authenticator/);
  });

  it('offers "Turn off" only to roles that may turn it off', () => {
    expect(canTurnOff({ mfaEnabled: true, mfaRequired: false })).toBe(true);
    expect(canTurnOff({ mfaEnabled: true, mfaRequired: true })).toBe(false);
    expect(canTurnOff({ mfaEnabled: false, mfaRequired: false })).toBe(false);
    expect(canTurnOff(null)).toBe(false);
  });

  it('reads the screen mode; without one it is the set-up, as the links of HR and of the start have it', () => {
    expect([twoStepMode(undefined), twoStepMode('anything'), twoStepMode('setup')]).toEqual(['choose', 'choose', 'choose']);
    expect([twoStepMode('backup'), twoStepMode(['off']), twoStepMode('remove-app'), twoStepMode('change-number')]).toEqual(['backup', 'off', 'remove-app', 'change-number']);
  });
});

describe('how two-step stands', () => {
  it('is read from the server', () => {
    expect(readTwoStep({ ...both, more: 1 })).toEqual(both);
    expect([readTwoStep(null), readTwoStep({}), readTwoStep('on')]).toEqual([null, null, null]);
  });

  it('follows from the one way an older server names', () => {
    expect(readTwoStep({ enabled: true, method: 'totp', enrolledAt: ENROLLED })).toMatchObject({ mobile: false, app: true, phone: null, channels: { sms: false, whatsapp: false }, testCode: null });
    expect(readTwoStep({ enabled: true, method: 'sms' })).toMatchObject({ mobile: true, app: false });
    expect(readTwoStep({ enabled: false, method: null })).toMatchObject({ method: null, mobile: false, app: false });
  });

  it('leaves nothing to do on a page that no longer fits', () => {
    const open = (status: TwoStepStatus) => (['choose', 'mobile', 'app', 'change-number', 'backup', 'remove-mobile', 'remove-app', 'off'] as const).filter((mode) => nothingToDo(mode, status) === null);
    expect(open(off)).toEqual(['choose', 'mobile', 'app']);
    expect(open(mobileOnly)).toEqual(['app', 'change-number', 'backup', 'off']);
    expect(open(appOnly)).toEqual(['mobile', 'backup', 'off']);
    expect(open(both)).toEqual(['change-number', 'backup', 'remove-mobile', 'remove-app', 'off']);
  });
});

describe('the code that proves the person', () => {
  it('names its way only when both are on', () => {
    expect([proofMethod(mobileOnly, 'sms'), proofMethod(appOnly, 'totp')]).toEqual([undefined, undefined]);
    expect([proofMethod(both, 'sms'), proofMethod(both, 'totp')]).toEqual(['sms', 'totp']);
  });

  it('is told apart from a refusal of the new number or of sending to it', () => {
    expect(refusesProof(refusal(400, 'That code is not correct.', 'CODE_WRONG'))).toBe(true);
    expect(refusesProof(refusal(400, 'Invalid authenticator code.', 'BAD_REQUEST'))).toBe(true);
    // Nobody confirmed that it is them: the code is still good.
    expect(refusesProof(refusal(403, 'Confirm it’s you to continue.', 'STEP_UP_REQUIRED'))).toBe(true);
    expect(refusesProof(refusal(400, 'Codes already go to this number.', 'BAD_REQUEST'))).toBe(false);
    expect(refusesProof(refusal(409, 'This number is on another account.', 'NUMBER_NEEDS_APPROVAL'))).toBe(false);
    expect(refusesProof(refusal(429, 'Too many codes requested.', 'CODE_LIMIT'))).toBe(false);
    expect(refusesProof({ isAxiosError: true, message: 'Network Error' })).toBe(false);
  });

  it('is not what a sign-in lacks that may not change two-step', () => {
    expect([isSignInRefusal('SIGN_IN_AGAIN'), isSignInRefusal('SIGN_IN_OTHER_WAY')]).toEqual([true, true]);
    expect([isSignInRefusal('CODE_WRONG'), isSignInRefusal('STEP_UP_REQUIRED'), isSignInRefusal(undefined)]).toEqual([false, false, false]);
  });
});

it('sends a number only when it can be one', () => {
  expect([numberToSend('98765 43210'), numberToSend('+91 98765 43210'), numberToSend('098765 43210')]).toEqual(['9876543210', '9876543210', '9876543210']);
  expect(numberToSend(' +971 50 123 4567 ')).toBe('+971 50 123 4567');
  // Ten digits that would pass for an Indian number.
  expect(numberToSend('+65 9876 5432')).toBe('+65 9876 5432');
  expect([numberToSend(''), numberToSend('98765'), numberToSend('12345 67890'), numberToSend('+91 12345 67890'), numberToSend('+12')]).toEqual([null, null, null, null, null]);
});

describe('after the last code', () => {
  it('a list waits to be saved, and a way added later ends the step at once', () => {
    expect(afterVerify(['aaaa-bbbb'])).toEqual({ codes: ['aaaa-bbbb'] });
    expect([afterVerify(null), afterVerify([])]).toEqual(['done', 'done']);
  });

  it('a lost answer is settled by how the account stands now', () => {
    const LATER = '2027-01-04T04:30:00.000Z';
    expect(hasHappened('mobile', off, mobileOnly)).toBe(true);
    expect(hasHappened('mobile', off, off)).toBe(false);
    expect(hasHappened('mobile', appOnly, { ...both, enrolledAt: LATER })).toBe(true);
    expect(hasHappened('app', off, appOnly)).toBe(true);
    expect(hasHappened('app', mobileOnly, both)).toBe(true);
    expect(hasHappened('app', mobileOnly, mobileOnly)).toBe(false);
    // Codes went to a mobile before too, so only the time of the set-up tells.
    expect(hasHappened('change-number', mobileOnly, mobileOnly)).toBe(false);
    expect(hasHappened('change-number', mobileOnly, { ...mobileOnly, enrolledAt: LATER })).toBe(true);
    expect([hasHappened('remove-app', both, mobileOnly), hasHappened('remove-app', both, both)]).toEqual([true, false]);
    expect([hasHappened('remove-mobile', both, appOnly), hasHappened('remove-mobile', both, both)]).toEqual([true, false]);
    expect([hasHappened('off', both, off), hasHappened('off', both, both)]).toEqual([true, false]);
  });

  it('new backup codes leave no trace, and the person hears that the old ones may be gone', () => {
    expect(hasHappened('backup', mobileOnly, { ...mobileOnly, enrolledAt: null })).toBe(false);
    expect([endOfLost('backup', mobileOnly, mobileOnly), endOfLost('backup', mobileOnly, null)]).toEqual(['not-done', 'not-done']);
    expect(lostAnswerText('backup')).toContain('old backup codes may not work');
    expect(lostAnswerText('off')).toContain('has not been done');
  });

  it('the step waits until the server could be asked, and lost backup codes are told apart', () => {
    expect([endOfLost('mobile', off, null), endOfLost('off', both, null)]).toEqual(['unknown', 'unknown']);
    expect([endOfLost('mobile', off, off), endOfLost('remove-app', both, both)]).toEqual(['not-done', 'not-done']);
    // Only the first way makes backup codes.
    expect([endOfLost('mobile', off, mobileOnly), endOfLost('app', off, appOnly)]).toEqual(['codes-lost', 'codes-lost']);
    expect([endOfLost('app', mobileOnly, both), endOfLost('off', both, off)]).toEqual(['done', 'done']);
  });
});

describe('the page Security', () => {
  const shown = (status: TwoStepStatus, mayTurnOff = true) => {
    const { rows, buttons } = twoStepRows(status, { mayTurnOff });
    return [...rows.flatMap((row) => row.buttons), ...buttons].map(({ mode }) => mode);
  };

  it('offers what fits how two-step stands', () => {
    expect(shown(off)).toEqual(['choose']);
    expect(shown(mobileOnly)).toEqual(['change-number', 'app', 'backup', 'off']);
    expect(shown(appOnly)).toEqual(['mobile', 'backup', 'off']);
    expect(shown(both)).toEqual(['change-number', 'remove-mobile', 'remove-app', 'backup', 'off']);
    expect(shown(both, false)).not.toContain('off');
  });

  it('offers no page that has nothing to do', () => {
    for (const status of [off, mobileOnly, appOnly, both]) for (const mode of shown(status)) expect(nothingToDo(mode, status)).toBeNull();
  });

  it('says which way is asked for first', () => {
    const titles = (status: TwoStepStatus) => twoStepRows(status, { mayTurnOff: true }).rows.map(({ title, isOn }) => [title, isOn]);
    expect(titles(both)).toEqual([['Mobile code · main way', true], ['Authenticator app', true]]);
    expect(titles(appOnly)).toEqual([['Mobile code', false], ['Authenticator app · main way', true]]);
    expect(twoStepRows(mobileOnly, { mayTurnOff: true }).summary).toBe('Sign-ins are confirmed with a code sent to +91••••••3210.');
    expect(twoStepRows(off, { mayTurnOff: false, recommended: true }).summary).toContain('recommended for your role');
  });

  it('keeps a number that is the only way', () => {
    expect([needsItsNumber(mobileOnly), needsItsNumber(both), needsItsNumber(appOnly), needsItsNumber(off)]).toEqual([true, false, false, false]);
  });
});

it('has the words of the website', () => {
  const read = (file: string) => readFileSync(path.resolve(__dirname, '../../../web/src', file), 'utf8');
  const website = ['components/settings/SettingsMfaCard.tsx', 'components/auth/PhoneCodeSetup.tsx', 'pages/SecuritySetupPage.tsx'].map(read).join('\n');
  const modes: TwoStepMode[] = ['choose', 'mobile', 'app', 'change-number', 'remove-mobile', 'remove-app', 'off'];
  const titles = modes.flatMap((mode) => [twoStepWords(mode, false).title, twoStepWords(mode, true).title]);
  const labels = [off, mobileOnly, appOnly, both].flatMap((status) => twoStepRows(status, { mayTurnOff: true }).rows.flatMap((row) => [row.title.split(' · ')[0], ...row.buttons.map(({ label }) => label)]));
  const words = [...titles, ...labels, twoStepWords('remove-app', true).text, twoStepWords('remove-mobile', true).text, 'Use a different number', 'Send on WhatsApp instead', 'Send a text message instead'];
  expect([...new Set(words)].filter((text) => !website.includes(text))).toEqual([]);
});
