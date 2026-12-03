import { describe, expect, it } from 'vitest';
import { parseRemembered, roleLabel, workspaceAfterSignIn, type ChoiceWorkspace } from './workspace-rules';
import { inviteView, newPasswordProblem, parsePendingInvite, PASSWORD_HELP, PENDING_INVITE_MS, utf8ByteLength, validInviteToken } from './invite-rules';

const ws = (id: string, active = false): ChoiceWorkspace => ({ companyId: id, companyName: `Co ${id}`, role: 'SALES', active });
const TOKEN = 'T'.repeat(43);

describe('Which workspace a fresh sign-in opens on this phone (mobile P7)', () => {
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

describe('Invitations in the phone app (mobile P8)', () => {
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
    // No composition rules (ASVS 5.0 V6.2.5).
    expect(newPasswordProblem('nonumbers!!', 'nonumbers!!')).toBeNull();
    expect(newPasswordProblem('correct horse battery staple', 'correct horse battery staple')).toBeNull();
    expect(PASSWORD_HELP).not.toMatch(/symbol|number/);
    expect(newPasswordProblem('Good-pass-2026', 'Good-pass-2025')).toBe('The two passwords are not the same.');
    expect(newPasswordProblem('Good-pass-2026', 'Good-pass-2026')).toBeNull();
  });

  it('counts characters, not UTF-16 units, and caps the size at 72 bytes like bcrypt', () => {
    expect(newPasswordProblem('😀😀😀😀😀', '😀😀😀😀😀')).toContain('at least 10');
    expect(utf8ByteLength('aé क😀')).toBe(1 + 2 + 1 + 3 + 4);
    expect(newPasswordProblem('a'.repeat(72), 'a'.repeat(72))).toBeNull();
    expect(newPasswordProblem('a'.repeat(73), 'a'.repeat(73))).toContain('72 bytes');
    expect(newPasswordProblem('क'.repeat(24), 'क'.repeat(24))).toBeNull();
    expect(newPasswordProblem('क'.repeat(30), 'क'.repeat(30))).toContain('72 bytes');
  });
});
