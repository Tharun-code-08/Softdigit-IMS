import {
  normalizeWorkspaceMailName,
  suggestWorkspaceMailName,
  workspaceMailNameProblem,
} from './workspace-mail-name';

/**
 * Every workspace sends in the platform's name, so a workspace must not be able to take a
 * name that reads as the platform, a mail-system role, a bank or a well-known brand.
 */
describe('workspace mail name rules', () => {
  it('accepts ordinary business names', () => {
    for (const name of ['ramraj', 'ramraj.cotton', 'sri-lakshmi-traders', 'abc123', 'bobby', 'gstar', 'ramraj.support']) {
      expect([name, workspaceMailNameProblem(name)]).toEqual([name, null]);
    }
  });

  it('needs 3 to 30 characters', () => {
    expect(workspaceMailNameProblem('ab')).toBe('length');
    expect(workspaceMailNameProblem('a'.repeat(31))).toBe('length');
    expect(workspaceMailNameProblem('a'.repeat(30))).toBeNull();
  });

  it('allows only lowercase letters and digits, starting with a letter, with single dots or hyphens between words', () => {
    for (const name of ['1ramraj', 'Ramraj', 'ram raj', 'ram_raj', 'ramraj.', '.ramraj', 'ram..raj', 'ram.-raj', 'ram@raj', 'ராம்ராஜ்', 'ram+raj']) {
      expect([name, workspaceMailNameProblem(name)]).toEqual([name, 'characters']);
    }
  });

  it('refuses roles and mail-system names, however they are punctuated', () => {
    for (const name of ['admin', 'support', 'billing', 'no-reply', 'noreply', 'post.master', 'mailer-daemon', 'abuse', 'office', 'help.desk']) {
      expect([name, workspaceMailNameProblem(name)]).toEqual([name, 'reserved']);
    }
  });

  it('refuses the platform, banks, payment services, government bodies and well-known brands', () => {
    for (const name of ['softdigit', 'softdigit.billing', 'hdfc', 'hdfcbank', 'hdfc-support', 'sbi', 'sbi.loans', 'loans.sbi', 'icicibank', 'paytm', 'paytm-refunds', 'razorpay', 'gst', 'gst.refund', 'incometax', 'google', 'googlepay', 'amazon.orders', 'upi', 'my-upi']) {
      expect([name, workspaceMailNameProblem(name)]).toEqual([name, 'reserved']);
    }
  });

  it('keeps short protected names from blocking ordinary words that merely start with them', () => {
    // sbi, bob, gst, upi and aws are refused only as a whole word.
    for (const name of ['sbindustries', 'bobby.stores', 'gstar', 'upindustries', 'awsome']) {
      expect([name, workspaceMailNameProblem(name)]).toEqual([name, null]);
    }
  });

  it('normalizes to the stored form', () => {
    expect(normalizeWorkspaceMailName('  RamRaj.Cotton ')).toBe('ramraj.cotton');
  });

  it('suggests a name from the company name, or nothing when none is usable', () => {
    expect(suggestWorkspaceMailName('Ramraj Cotton Pvt Ltd')).toBe('ramrajcotton');
    expect(suggestWorkspaceMailName('Sri Lakshmi Traders & Co.')).toBe('srilakshmitraders');
    expect(suggestWorkspaceMailName('HDFC Bank')).toBe('');
    expect(suggestWorkspaceMailName('AB')).toBe('');
    expect(suggestWorkspaceMailName('ராம்ராஜ்')).toBe('');
    expect(suggestWorkspaceMailName('A Very Long Company Name That Keeps Going And Going On')).toHaveLength(30);
  });
});
