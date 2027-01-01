import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeProblem, codeQuestion, CODE_TEXT, firstChannel, firstMethod, lockedText, mayType, secondsLeft, sendAgainText, sentJustNow } from './code-form';
import { NO_CODE_TYPED } from './hr-code';
import type { HrTwoStep } from './hr-door';

const NOW = Date.parse('2026-12-23T04:30:00.000Z');
const twoStep: HrTwoStep = { enabled: true, method: null, mobile: true, app: false, phone: '••••• ••210', channels: { sms: true, whatsapp: true } };
const nothing = { sent: null, hasCode: false };
const refusal = (code: string, { status = 400, message = 'Why.', details }: { status?: number; message?: string; details?: object } = {}) => ({ isAxiosError: true, response: { status, data: { success: false, error: { code, message, details } } } });

describe('how the person gets their code', () => {
  it('is the way they confirm a sign-in, else the one they have', () => {
    expect([firstMethod({ method: 'sms', app: true }), firstMethod({ method: null, app: true }), firstMethod({ method: null, app: false })]).toEqual(['sms', 'totp', 'sms']);
    expect([firstChannel(twoStep), firstChannel({ channels: { sms: false, whatsapp: true } }), firstChannel({ channels: { sms: false, whatsapp: false } })]).toEqual(['sms', 'whatsapp', null]);
  });

  it('asks for a code only once there can be one', () => {
    expect(mayType({ method: 'totp', ...nothing })).toBe(true);
    expect(mayType({ method: 'sms', ...nothing })).toBe(false);
    expect(mayType({ method: 'sms', sent: null, hasCode: true })).toBe(true);
  });

  it('is said before and after it was sent', () => {
    expect(codeQuestion({ method: 'sms', ...nothing }, twoStep)).toBe('We send a 6-digit code to ••••• ••210.');
    expect(codeQuestion({ method: 'sms', sent: { phone: '••••• ••210', channel: 'whatsapp' }, hasCode: false }, twoStep)).toBe('We sent a 6-digit code on WhatsApp to ••••• ••210.');
    expect(codeQuestion({ method: 'sms', sent: null, hasCode: true }, { ...twoStep, phone: null })).toBe('Type the 6-digit code we sent to your mobile.');
    const none = { ...twoStep, channels: { sms: false, whatsapp: false } };
    expect(codeQuestion({ method: 'sms', ...nothing }, none)).toBe('We cannot send codes right now. Try again later.');
    expect(codeQuestion({ method: 'sms', ...nothing }, { ...none, app: true })).toBe('We cannot send codes right now. Use your authenticator app.');
  });
});

describe('a refused code', () => {
  const waitUntil = sentJustNow(NOW);
  const problem = (error: unknown) => codeProblem(error, { now: NOW, waitUntil });

  it('has the words of the server, which say how many tries are left', () => {
    expect(problem(refusal('CODE_WRONG', { message: 'That code is not correct. 4 tries left before your login is locked for a while.' }))).toEqual({
      text: 'That code is not correct. 4 tries left before your login is locked for a while.', waitUntil, lockedUntil: null,
    });
  });

  it('lets nobody wait for a new one when the old one is of no use any more', () => {
    for (const code of ['CODE_ENDED', 'CODE_TRIES_USED']) expect(problem(refusal(code)).waitUntil).toBeNull();
  });

  it('says how long the login is locked', () => {
    const { lockedUntil } = problem(refusal('LOGIN_LOCKED', { details: { retryAfterSeconds: 900 } }));
    expect(lockedText(lockedUntil ?? 0, NOW)).toBe('There were too many wrong codes. Try again after 10:15.');
    expect(problem(refusal('LOGIN_LOCKED', { message: 'Too many wrong codes.' }))).toEqual({ text: 'Too many wrong codes.', waitUntil: null, lockedUntil: null });
  });

  it('says how long to wait for the next one', () => {
    const { text, waitUntil: until } = problem(refusal('CODE_LIMIT', { status: 429, message: 'Too many codes have been sent to this number.', details: { retryAfterSeconds: 3600 } }));
    expect([text, secondsLeft(until, NOW)]).toEqual(['Too many codes have been sent to this number.', 3600]);
    expect(problem(refusal('TOO_MANY_REQUESTS', { status: 429, message: 'ThrottlerException: Too Many Requests' })).text).toBe(CODE_TEXT.tooOften);
  });
});

it('the wait goes on while the app is in the background', () => {
  const until = sentJustNow(NOW);
  expect([secondsLeft(until, NOW), secondsLeft(until, NOW + 45_400), secondsLeft(until, NOW + 90_000), secondsLeft(null, NOW)]).toEqual([60, 15, 0, 0]);
  expect([sendAgainText(15), sendAgainText(3600), sendAgainText(0)]).toEqual(['Send a new code in 15 s', 'Send a new code in 60 min', 'Send a new code']);
});

it('has the words of the website', () => {
  const read = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8');
  const website = ['features/hr/door/CodeForm.tsx', 'features/hr/door/HrDoor.tsx', 'api/client.ts'].map(read).join('\n');
  expect([...Object.values(CODE_TEXT), NO_CODE_TYPED].filter((words) => !website.includes(words))).toEqual([]);
});
