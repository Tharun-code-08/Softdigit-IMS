import { renderNoticeEmail } from '../../common/mail/design/notice';
import { countKinds, waitingInApp, waitingMail } from './waiting-text';
import { isMailDue } from './waiting-times';

const counts = countKinds([{ kind: 'CORRECTION' }, { kind: 'CORRECTION' }, { kind: 'NEW_PHONE' }, { kind: 'DAY' }]);
const mail = (more: { forOwner?: boolean; asksNow?: boolean } = {}) => waitingMail(counts, { companyName: 'Example Traders', origin: 'https://app.example.com', forOwner: false, asksNow: false, ...more });

describe('what HR reads about what waits', () => {
  it('says how many of each kind, in the order of Approvals, and leads there', () => {
    expect(waitingInApp(counts, { forOwner: false })).toEqual({
      title: 'Waiting for you in HR', message: '2 requests for a correction, 1 day that is not complete and 1 new phone to approve.', link: '/hr/approvals',
    });
    expect(waitingInApp(countKinds([{ kind: 'CHECK_OUT' }]), { forOwner: true })).toEqual({ title: 'Only you can decide this in HR', message: '1 automatic check-out to confirm.', link: '/hr/approvals?for=owner' });
    expect(waitingInApp(countKinds([{ kind: 'HOLIDAY_WORK' }, { kind: 'EXTRA_TIME' }, { kind: 'EXTRA_TIME' }]), { forOwner: false }).message).toBe('2 entries of extra time to confirm and 1 choice for work on a holiday.');
  });

  it('has the same in the email, with a button and without a name', () => {
    expect(mail()).toMatchObject({
      subject: 'This waits for you in HR – Example Traders', list: ['2 requests for a correction', '1 day that is not complete', '1 new phone to approve'],
      button: { label: 'Open Approvals', url: 'https://app.example.com/hr/approvals' },
    });
    expect(mail({ forOwner: true }).subject).toBe('Only you can decide this in HR – Example Traders');
    expect(mail({ forOwner: true, asksNow: true })).toMatchObject({ subject: 'A request in HR waits for you – Example Traders', button: { url: 'https://app.example.com/hr/approvals?for=owner' } });
    expect(renderNoticeEmail(mail()).text).toContain('1 new phone to approve');
  });
});

describe('when the email goes out', () => {
  const at = (time: string, day = '2026-12-24') => new Date(`${day}T${time}:00+05:30`);
  const isDue = (mailed: Date | null, now: Date) => isMailDue(mailed, now, 'Asia/Kolkata');

  it('once a day from 9:00 on, on the clocks of the company', () => {
    expect([isDue(null, at('08:59')), isDue(null, at('09:00')), isDue(at('09:05', '2026-12-23'), at('09:00')), isDue(at('09:00'), at('09:15'))]).toEqual([false, true, true, false]);
    // One that went out at once in the night does not stand for the one of the morning.
    expect(isDue(at('08:30'), at('09:01'))).toBe(true);
  });

  it('not any more in the afternoon', () => {
    expect([isDue(null, at('14:59')), isDue(null, at('15:00')), isDue(null, at('23:00'))]).toEqual([true, false, false]);
  });
});
