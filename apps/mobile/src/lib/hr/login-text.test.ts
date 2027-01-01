import { describe, expect, it } from 'vitest';
import type { LastDay } from './job-types';
import { approvalText, codeTimeText, explainLogin, hasPhones, invitedOutcome, loginSteps, loginWarnings, phoneStatus, showsLogin, signedOutLast, type LoginFor } from './login-text';
import type { StaffLogin, StaffLoginState, StaffPhone } from './login-types';

const login = (state: StaffLoginState, patch: Partial<StaffLogin> = {}): StaffLogin => ({
  employeeId: 'e1', name: 'Asha Rao', phone: '+91 98000 00001', state, problems: [], working: true, numberChanged: false, numberProven: true,
  invitedAt: '2026-12-20T06:00:00.000Z', expiresAt: '2026-12-23T06:00:00.000Z', joinedAt: '2026-12-21T04:30:00.000Z', phoneWaiting: false, ...patch,
});
const left = (patch: Partial<LastDay> = {}): LastDay => ({ day: '2026-12-10', kind: 'RESIGNED', reason: null, by: 'Meena', at: '2026-12-01T06:00:00.000Z', loginSendsUntil: null, loginClosedAt: null, ...patch });
const owner: LoginFor = { canInvite: true, isOwn: false, isPayHidden: false, changePeople: true, showCode: true, readOnly: false };
const steps = (one: StaffLogin, who: Partial<LoginFor> = {}) => Object.entries(loginSteps(one, { ...owner, ...who })).flatMap(([name, may]) => (may ? [name] : []));

describe('what a login means', () => {
  it('has its times by the clocks of the company', () => {
    expect(explainLogin(login('INVITED'), null)).toBe('Waiting for the first sign-in with this number. The invitation works until 23 Dec 2026, 11:30.');
    expect(explainLogin(login('JOINED'), null)).toBe('Joined on 21 Dec 2026, 10:00.');
    expect(explainLogin(login('JOINED', { numberProven: false }), null)).toContain('The number is not proven yet');
  });

  it('tells one that was closed after the last day from one that HR has blocked', () => {
    const closed = left({ loginClosedAt: '2026-12-13T00:10:00.000Z' });
    expect(explainLogin(login('BLOCKED', { working: false }), closed)).toBe('Closed on Sun 13 Dec 2026, after the last day. It opens again when the last day is taken back.');
    expect(explainLogin(login('BLOCKED'), closed)).toMatch(/^Signed out of this company everywhere/);
  });
});

describe('the steps', () => {
  it.each<[StaffLoginState, string[]]>([
    ['NOT_INVITED', ['invite']], ['INVITED', ['invite', 'code', 'cancel']], ['EXPIRED', ['invite', 'cancel']],
    ['JOINED', ['code', 'block', 'reset']], ['BLOCKED', ['unblock', 'reset']], ['OTHER_LOGIN', []],
  ])('of one that is %s', (state, expected) => {
    expect(steps(login(state))).toEqual(expected);
  });

  it('a changed number is corrected first, and then there is a code again', () => {
    expect(steps(login('JOINED', { numberChanged: true }))).toEqual(['invite', 'block', 'reset']);
  });

  it('a wrong number stands in the way of an invitation, and a missing birth date does not', () => {
    expect(loginSteps(login('NOT_INVITED', { problems: ['NUMBER_WRONG'] }), owner).isInviteBlocked).toBe(true);
    expect(loginSteps(login('NOT_INVITED', { problems: ['BIRTH_DATE_MISSING'] }), owner).isInviteBlocked).toBe(false);
  });

  it('that open the own login, or that of somebody whose pay is hidden, are for the Owner', () => {
    expect(steps(login('JOINED'), { isOwn: true })).toEqual(['block']);
    expect(steps(login('BLOCKED'), { isPayHidden: true })).toEqual(['reset']);
  });

  it('of an Admin in a company with an HR role are fewer', () => {
    expect(steps(login('JOINED'), { changePeople: false, showCode: false })).toEqual(['block']);
  });

  it('after the plan has ended only shut somebody out', () => {
    expect(steps(login('JOINED'), { readOnly: true })).toEqual(['block']);
    expect([steps(login('INVITED'), { readOnly: true }), steps(login('BLOCKED'), { readOnly: true })]).toEqual([[], []]);
  });

  it('do not open the login of somebody who has left', () => {
    expect(steps(login('BLOCKED', { working: false }))).toEqual(['reset']);
    expect(steps(login('INVITED', { working: false }))).toEqual(['cancel']);
  });
});

it('while inviting is switched off, only a login that is open is shown, or the phones of a paid one', () => {
  const shows = (state: StaffLoginState | undefined, patch: object = {}) => showsLogin({ canInvite: false, state, isUnknown: false, hasPaidPhones: false, ...patch });
  expect((['NOT_INVITED', 'INVITED', 'EXPIRED', 'JOINED', 'BLOCKED', 'OTHER_LOGIN', undefined] as const).map((state) => shows(state))).toEqual([false, true, true, true, true, false, false]);
  expect([shows('OTHER_LOGIN', { hasPaidPhones: true }), shows(undefined, { isUnknown: true }), shows('NOT_INVITED', { canInvite: true })]).toEqual([true, true, true]);
});

describe('what HR has to know first', () => {
  it('is an open login of somebody who has left', () => {
    expect(loginWarnings(login('JOINED', { working: false }), left({ loginSendsUntil: '2026-12-12' }))).toEqual([{ tone: 'info', text: 'This employee has left. The login closes by itself after Sat 12 Dec 2026. Until then the phone may send its last check-ins.' }]);
    expect(loginWarnings(login('INVITED', { working: false }), null)).toEqual([{ tone: 'warning', text: 'This employee has left, but the login is still open. Cancel the invitation.' }]);
  });

  it('is what is wrong with the number, but not of a paid login', () => {
    expect(loginWarnings(login('NOT_INVITED', { numberChanged: true, problems: ['NUMBER_USED_TWICE'] }), null).map(({ text }) => text)).toEqual(['The mobile number was changed. The invitation still belongs to the old number.', 'Another employee has the same mobile number. One number opens one login.']);
    expect(loginWarnings(login('OTHER_LOGIN', { problems: ['NUMBER_MISSING'] }), null)).toEqual([]);
  });
});

it('an invitation says for each one who was not invited why', () => {
  const asked = [{ id: 'e1', name: 'Asha Rao' }, { id: 'e2', name: 'Ravi' }];
  expect(invitedOutcome(asked, [{ employeeId: 'e1', result: 'INVITED' }, { employeeId: 'e2', result: 'NOT_INVITED', reason: 'LEFT', message: 'Has left.' }])).toMatchObject({
    title: 'Invited: 1 person', notInvited: 'Not invited: 1 person', refused: [{ id: 'e2', name: 'Ravi', why: 'Has left.' }],
  });
  expect(invitedOutcome(asked, [{ employeeId: 'gone', result: 'NOT_INVITED', reason: 'NOT_FOUND', message: 'No.' }])).toMatchObject({ title: 'Invited: 0 people', text: 'Nobody was invited. The reasons are below.', refused: [{ name: 'Employee' }] });
  expect(invitedOutcome(asked, [{ employeeId: 'e1', result: 'NUMBER_UPDATED' }]).notInvited).toBeNull();
});

it('phones that are signed out come last, and one that waits says who approves it', () => {
  const phone = (id: string, state: StaffPhone['state']): StaffPhone => ({ id, name: 'Vivo Y18', state, firstSeenAt: '2026-12-23T03:20:00.000Z', lastSeenAt: '2026-12-23T03:20:00.000Z' });
  expect(signedOutLast([phone('a', 'REMOVED'), phone('b', 'WAITING'), phone('c', 'APPROVED')]).map(({ id }) => id)).toEqual(['b', 'c', 'a']);
  expect([phoneStatus(phone('b', 'WAITING'), true), phoneStatus(phone('b', 'WAITING'), false)]).toEqual(['phone-waiting', 'waiting']);
  const who = { mayApprove: false, ownerApproves: false, hasHrRole: true };
  expect([{ ...who, mayApprove: true }, { ...who, ownerApproves: true }, who, { ...who, hasHrRole: false }].map((one) => approvalText('Asha', one))).toEqual([
    'Approve it if Asha uses this phone now.', 'The Owner approves this phone.', 'The Owner or HR approves a new phone.', 'The Owner approves a new phone.',
  ]);
  expect((['JOINED', 'BLOCKED', 'OTHER_LOGIN', 'INVITED'] as const).map(hasPhones)).toEqual([true, true, true, false]);
});

it('counts a code down in minutes and seconds', () => {
  expect([600, 65, 9, 0].map(codeTimeText)).toEqual(['10:00', '1:05', '0:09', '0:00']);
});
