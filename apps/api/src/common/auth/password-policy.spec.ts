import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COMMON_PASSWORD_COUNT,
  isCommonPassword,
  parsePasswordList,
  passwordProblem,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULE,
} from './password-policy';

// OWASP ASVS 5.0 V6.2.4 (common passwords), V6.2.5 (no composition rules), V6.2.8 (bcrypt's 72 bytes).

describe('password policy', () => {
  it('has no composition rules', () => {
    expect(passwordProblem('correct horse battery staple')).toBeNull();
    expect(passwordProblem('abcdefghijk')).toBeNull();
    expect(passwordProblem('ABCDEFGHIJK')).toBeNull();
    expect(passwordProblem('ledgerbookshop')).toBeNull();
    expect(PASSWORD_RULE).not.toMatch(/symbol|number|letter/);
  });

  it('needs at least 10 characters, counted as code points', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(10);
    expect(passwordProblem('abcdefghi')).toMatch(/at least 10 characters/);
    expect(passwordProblem('abcdefghik')).toBeNull();
    // 5 emoji are 10 UTF-16 units but only 5 characters.
    expect('😀😀😀😀😀'.length).toBe(10);
    expect(passwordProblem('😀😀😀😀😀')).toMatch(/at least 10 characters/);
    expect(passwordProblem('😀😀😀😀😀😀😀😀😀😀')).toBeNull();
    // 9 Devanagari letters: too short, whatever the byte count.
    expect(passwordProblem('कखगघङचछजझ')).toMatch(/at least 10 characters/);
  });

  it('caps the length at 72 bytes, as bcrypt ignores the rest', () => {
    expect(PASSWORD_MAX_BYTES).toBe(72);
    expect(passwordProblem('a'.repeat(72))).toBeNull();
    expect(passwordProblem('a'.repeat(73))).toMatch(/at most 72 bytes/);
    // 30 Devanagari characters: 30 characters but 90 bytes.
    const devanagari = 'क'.repeat(30);
    expect([...devanagari].length).toBe(30);
    expect(Buffer.byteLength(devanagari, 'utf8')).toBe(90);
    expect(passwordProblem(devanagari)).toBe(
      'Password is too long: use at most 72 bytes; non-English characters count as 2-4 bytes each.',
    );
    // 24 Devanagari characters are exactly 72 bytes.
    expect(passwordProblem('क'.repeat(24))).toBeNull();
    // 18 emoji are 72 bytes; 19 are 76.
    expect(passwordProblem('😀'.repeat(18))).toBeNull();
    expect(passwordProblem('😀'.repeat(19))).toMatch(/at most 72 bytes/);
  });

  it('refuses common passwords, ignoring case and surrounding spaces', () => {
    for (const common of ['qwertyuiop', '1234567890', 'basketball', 'christopher', 'charlie123', '1q2w3e4r5t']) {
      expect(passwordProblem(common)).toMatch(/too common/);
    }
    expect(passwordProblem('QwertyUIOP')).toMatch(/too common/);
    expect(passwordProblem('  BASKETBALL  ')).toMatch(/too common/);
    expect(isCommonPassword('Password')).toBe(true);
    expect(isCommonPassword('correct horse battery staple')).toBe(false);
  });

  it('loads the whole bundled SecLists list once', () => {
    const text = readFileSync(join(__dirname, 'common-passwords.txt'), 'utf8');
    expect(text).toMatch(/SecLists/);
    expect(text).toMatch(/MIT/);
    expect(COMMON_PASSWORD_COUNT).toBeGreaterThanOrEqual(9900);
    expect(isCommonPassword('123456')).toBe(true);
  });

  it('parses comments, blank lines and CRLF', () => {
    expect([...parsePasswordList('# header\r\nOne\r\n\r\n  two  \n#three\n')]).toEqual(['one', 'two']);
  });

  it('refuses the email address or its local part when the email is known', () => {
    const email = 'Ravi.Kumar@Example.in';
    expect(passwordProblem('ravi.kumar@example.in', { email })).toMatch(/email address/);
    expect(passwordProblem(' RAVI.KUMAR ', { email })).toMatch(/email address/);
    expect(passwordProblem('ravi.kumar-ledger', { email })).toBeNull();
    expect(passwordProblem('ravi.kumar@example.in')).toBeNull();
    expect(passwordProblem('ravi.kumar@example.in', { email: null })).toBeNull();
  });
});
