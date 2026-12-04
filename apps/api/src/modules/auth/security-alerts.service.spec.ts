import { describeDevice, describeSecurityAlert, SecurityAlertsService } from './security-alerts.service';
import { renderNoticeEmail } from '../../common/mail/design/notice';

function setup(opts: { configured?: boolean; user?: unknown; redisSet?: jest.Mock; sendFails?: boolean } = {}) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(
        opts.user === undefined ? { id: 'u1', email: 'priya@example.com', name: 'Priya', isActive: true } : opts.user,
      ),
    },
  };
  const mail = {
    isConfigured: jest.fn().mockReturnValue(opts.configured ?? true),
    sendPlatformMail: opts.sendFails
      ? jest.fn().mockRejectedValue(new Error('SES down'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const config = { get: jest.fn().mockReturnValue('https://app.softdigitconsulting.com') };
  const redis = opts.redisSet ? { set: opts.redisSet } : undefined;
  const svc = new SecurityAlertsService(prisma as never, mail as never, config as never, redis as never);
  return { svc, prisma, mail, redis };
}

describe('SecurityAlertsService', () => {
  it('sends a sensitive platform email to the account address', async () => {
    const { svc, mail } = setup();
    await svc.notify('u1', 'password_changed', { ip: '1.2.3.4', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0' });
    expect(mail.sendPlatformMail).toHaveBeenCalledTimes(1);
    const sent = mail.sendPlatformMail.mock.calls[0][0];
    expect(sent).toMatchObject({ to: 'priya@example.com', sensitive: true, subject: 'Your password was changed – SoftdigitIMS' });
    expect(sent.text).toContain('Chrome on Windows');
    expect(sent.text).toContain('1.2.3.4');
    expect(sent.html).toContain('https://app.softdigitconsulting.com/forgot-password');
  });

  it('sends to another address when asked (the old address after an email change)', async () => {
    const { svc, mail } = setup();
    await svc.notify('u1', 'email_changed', {}, { to: 'old@example.com', oldEmail: 'old@example.com', newEmail: 'priya@example.com' });
    expect(mail.sendPlatformMail.mock.calls[0][0].to).toBe('old@example.com');
    expect(mail.sendPlatformMail.mock.calls[0][0].text).toContain('changed from this address to priya@example.com');
  });

  it('does not repeat the same alert within its window', async () => {
    const redisSet = jest.fn().mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    const { svc, mail } = setup({ redisSet });
    await svc.notify('u1', 'new_sign_in', { deviceKey: 'device-1' });
    await svc.notify('u1', 'new_sign_in', { deviceKey: 'device-1' });
    expect(mail.sendPlatformMail).toHaveBeenCalledTimes(1);
    expect(redisSet).toHaveBeenCalledWith('security-alert:new_sign_in:u1:device-1', '1', 'EX', 86400, 'NX');
  });

  it('still sends when Redis fails', async () => {
    const { svc, mail } = setup({ redisSet: jest.fn().mockRejectedValue(new Error('redis down')) });
    await svc.notify('u1', 'mfa_disabled');
    expect(mail.sendPlatformMail).toHaveBeenCalledTimes(1);
  });

  it('never throws: a failed send is logged and dropped', async () => {
    const { svc } = setup({ sendFails: true });
    await expect(svc.notify('u1', 'password_reset')).resolves.toBeUndefined();
  });

  it('sends nothing when mail is not configured or the user is gone', async () => {
    const a = setup({ configured: false });
    await a.svc.notify('u1', 'password_changed');
    expect(a.mail.sendPlatformMail).not.toHaveBeenCalled();
    const b = setup({ user: null });
    await b.svc.notify('u1', 'password_changed');
    expect(b.mail.sendPlatformMail).not.toHaveBeenCalled();
  });
});

describe('describeDevice', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', 'Chrome on Windows'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge on Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1', 'Safari on iPhone or iPad'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/133.0', 'Firefox on Mac'],
    ['okhttp/4.12.0', 'SoftdigitIMS app'],
    ['', 'Unknown device'],
  ])('%s → %s', (ua, expected) => {
    expect(describeDevice(ua)).toBe(expected);
  });

  it('prefers the name the device gave itself', () => {
    expect(describeDevice('okhttp/4.12.0', "Priya's Pixel 8")).toBe("Priya's Pixel 8");
  });
});

describe('describeSecurityAlert', () => {
  it('leaves out the device row when the change was made on the person’s behalf', () => {
    const email = renderNoticeEmail(describeSecurityAlert('api_key_created', 'Priya', {}, { apiKeyName: 'Tally sync' }, 'https://app.example'));
    expect(email.text).toContain('Tally sync');
    expect(email.text).not.toContain('Unknown device');
  });

  it('escapes names in the HTML', () => {
    const email = renderNoticeEmail(describeSecurityAlert('api_key_created', '<b>x</b>', {}, { apiKeyName: '<script>' }, 'https://app.example'));
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<b>x</b>');
  });
});
