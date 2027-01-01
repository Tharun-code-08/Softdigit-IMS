import { describe, expect, it } from 'vitest';
import { parseRemembered, roleLabel, waitingByCompany, workspaceAfterSignIn, type ChoiceWorkspace } from './workspace-rules';
import { inviteView, newPasswordProblem, parsePendingInvite, passwordChangeProblems, PENDING_INVITE_MS, validInviteToken } from './invite-rules';

const ws = (id: string, active = false): ChoiceWorkspace => ({ companyId: id, companyName: `Co ${id}`, role: 'SALES', active });
const TOKEN = 'T'.repeat(43);

describe('Which workspace a fresh sign-in opens on this phone', () => {
  it('one workspace: open it and remember it, no question', () => {
    expect(workspaceAfterSignIn([ws('A', true)], null)).toEqual({ action: 'stay', remember: 'A' });
    expect(workspaceAfterSignIn([], null)).toEqual({ action: 'stay', remember: null });
  });

  it('first time on this phone with a choice: ask once', () => {
    expect(workspaceAfterSignIn([ws('A', true), ws('B')], null)).toEqual({ action: 'pick' });
  });

  it('later: the one this phone used last, even when the server opened another', () => {
    expect(workspaceAfterSignIn([ws('A', true), ws('B')], 'B')).toEqual({ action: 'switch', companyId: 'B' });
    expect(workspaceAfterSignIn([ws('A', true), ws('B')], 'A')).toEqual({ action: 'stay', remember: 'A' });
  });

  it("removed from this phone's workspace: the server's choice stands and is remembered", () => {
    expect(workspaceAfterSignIn([ws('A', true), ws('B')], 'GONE')).toEqual({ action: 'stay', remember: 'A' });
  });

  it('reads the remembered choices safely, and names roles plainly', () => {
    expect(parseRemembered(JSON.stringify({ u1: 'A', u2: 7 }))).toEqual({ u1: 'A' });
    expect(parseRemembered('nope')).toEqual({});
    expect(parseRemembered('[1]')).toEqual({});
    expect(roleLabel('INVENTORY_MANAGER')).toBe('Inventory manager');
    expect(roleLabel('OWNER')).toBe('Owner');
  });
});

describe('a change of the password', () => {
  const typed = { current: 'Old-pass12', next: 'New-pass12!', again: 'New-pass12!' };

  it('marks each field that is wrong, all at once', () => {
    expect(passwordChangeProblems(typed)).toEqual({});
    expect(Object.keys(passwordChangeProblems({ current: '', next: 'short', again: 'other' }))).toEqual(['current', 'next', 'again']);
    expect(passwordChangeProblems({ ...typed, again: 'New-pass12' })).toEqual({ again: 'The two passwords are not the same.' });
  });
});

describe('Invitations in the phone app', () => {
  it('picks the screen from who is signed in and whether the email has an account', () => {
    expect(inviteView('Asha@Example.com', true, 'asha@example.com ')).toBe('join');
    expect(inviteView('asha@example.com', true, 'ravi@example.com')).toBe('other-account');
    expect(inviteView('asha@example.com', true, null)).toBe('sign-in');
    expect(inviteView('asha@example.com', false, undefined)).toBe('create');
  });

  it('only well-formed tokens leave the link', () => {
    expect(validInviteToken(TOKEN)).toBe(TOKEN);
    expect(validInviteToken([TOKEN, 'x'])).toBe(TOKEN);
    expect(validInviteToken('short')).toBeNull();
    expect(validInviteToken(`${TOKEN}<`)).toBeNull();
    expect(validInviteToken(undefined)).toBeNull();
  });

  it('keeps an invitation for an hour before a sign-in', () => {
    const now = 1_000_000_000;
    expect(parsePendingInvite(JSON.stringify({ token: TOKEN, savedAt: now - 1000 }), now, PENDING_INVITE_MS)).toBe(TOKEN);
    expect(parsePendingInvite(JSON.stringify({ token: TOKEN, savedAt: now - PENDING_INVITE_MS - 1 }), now, PENDING_INVITE_MS)).toBeNull();
    expect(parsePendingInvite(JSON.stringify({ token: 'bad', savedAt: now }), now, PENDING_INVITE_MS)).toBeNull();
    expect(parsePendingInvite('not json', now, PENDING_INVITE_MS)).toBeNull();
  });

  it('checks the password the way the server does', () => {
    expect(newPasswordProblem('Short1!', 'Short1!')).toContain('at least 10');
    expect(newPasswordProblem('nonumbers!!', 'nonumbers!!')).toContain('one number');
    expect(newPasswordProblem('Good-pass-2026', 'Good-pass-2025')).toBe('The two passwords are not the same.');
    expect(newPasswordProblem('Good-pass-2026', 'Good-pass-2026')).toBeNull();
  });
});

describe('what waits on the phone', () => {
  it("are counted by the workspace they were made in, and only this person's", () => {
    const rows = [
      { owner: 'u1:s1', state: 'pending', companyId: 'A' },
      { owner: 'u1:s1', state: 'conflict', companyId: 'A' },
      { owner: 'u1:s1', state: 'done', companyId: 'A' },
      { owner: 'u1:s2', state: 'pending', companyId: 'B' },
      { owner: 'u2:s1', state: 'pending', companyId: 'A' },
      { owner: 'u1:s1', state: 'pending' },
      // A call or a note of the CRM: it stands under the person and the company.
      { owner: 'u1:B', state: 'conflict', companyId: 'B' },
    ];
    expect(waitingByCompany(rows, 'u1')).toEqual({ A: 2, B: 2 });
  });
});
