import { BadRequestException } from '@nestjs/common';
import { breaches, type CheckInput, DEFAULT_RULES, type OutsideInput } from './ops-alerts.service';
import { OpsPagerService, parsePager, validatePager } from './ops-pager.service';
import { parseBackupStatus, siteUrls } from './outside-checks.service';
import { compareVersions, validateMinVersions } from './platform-releases.service';

const NOW = new Date('2027-06-22T12:00:00.000Z');
const H = 3_600_000;
const quiet: CheckInput['snapshot'] = { database: { usagePct: 10 }, disk: [], cpuLoadPct: 5, memoryUsagePct: 20, httpErrorsDelta5m: 0 };
const run = (outside: OutsideInput) => breaches({ components: [], snapshot: quiet, queues: [], outside, now: NOW }, DEFAULT_RULES).map((b) => b.key);

describe('release 12 outside checks', () => {
  it('raises nothing when everything outside is healthy', () => {
    expect(
      run({
        payments: { lastWebhookAt: new Date(NOW.getTime() - H), paymentsStarted: 4, windowHours: 12, badSignaturesLastHour: 0 },
        whatsapp: { sender: { status: 'CONNECTED', quality: 'GREEN' }, template: { status: 'APPROVED' } },
        signInCodes: { failedLastHour: 0, sentLast24h: 10, dailyCap: 500 },
        push: { failedLastHour: 0 },
        sites: [{ url: 'https://app.example.com', ok: true, detail: 'HTTP 200', certDaysLeft: 60 }],
        backups: { lastBackupAt: new Date(NOW.getTime() - 3 * H), lastRestoreDrillAt: new Date(NOW.getTime() - 10 * 24 * H) },
      }),
    ).toEqual([]);
  });

  it('flags webhook silence only while payments are being started, and bad signatures', () => {
    const old = new Date(NOW.getTime() - 13 * H);
    expect(run({ payments: { lastWebhookAt: old, paymentsStarted: 0, windowHours: 12, badSignaturesLastHour: 0 } })).toEqual([]);
    expect(run({ payments: { lastWebhookAt: old, paymentsStarted: 2, windowHours: 12, badSignaturesLastHour: 0 } })).toEqual(['payment_webhook_silence']);
    expect(run({ payments: { lastWebhookAt: null, paymentsStarted: 1, windowHours: 12, badSignaturesLastHour: 3 } })).toEqual(['payment_webhook_silence', 'payment_webhook_bad_signature']);
  });

  it('flags the WhatsApp number and template, sign-in code failures and the daily cap, and push refusals', () => {
    expect(run({ whatsapp: { sender: { status: 'FLAGGED', quality: 'GREEN' }, template: { status: 'REJECTED' } } })).toEqual(['whatsapp_sender', 'whatsapp_template']);
    expect(run({ whatsapp: { sender: { status: 'CONNECTED', quality: 'RED' }, template: null } })).toEqual(['whatsapp_sender']);
    expect(run({ signInCodes: { failedLastHour: 5, sentLast24h: 400, dailyCap: 500 } })).toEqual(['sign_in_code_failures_hour', 'sign_in_code_cap_pct']);
    // No cap configured: the share check stays quiet.
    expect(run({ signInCodes: { failedLastHour: 0, sentLast24h: 400, dailyCap: 0 } })).toEqual([]);
    expect(run({ push: { failedLastHour: 20 } })).toEqual(['push_failures_hour']);
  });

  it('flags a site that does not answer and a certificate close to expiry, per host', () => {
    expect(
      run({
        sites: [
          { url: 'https://app.example.com/login', ok: false, detail: 'HTTP 502', certDaysLeft: 40 },
          { url: 'https://admin.example.com', ok: true, detail: 'HTTP 200', certDaysLeft: 5 },
        ],
      }),
    ).toEqual(['site_down:app.example.com', 'cert_expiry_days:admin.example.com']);
  });

  it('flags an old backup and an old (or missing) restore drill', () => {
    expect(run({ backups: { lastBackupAt: new Date(NOW.getTime() - 27 * H), lastRestoreDrillAt: null } })).toEqual(['backup_age_hours', 'restore_drill_age_days']);
  });

  it('reads site addresses and the backup status file', () => {
    expect(siteUrls(' https://a.example.com , ftp://x, not a url,http://b.example.com/health ')).toEqual(['https://a.example.com', 'http://b.example.com/health']);
    expect(siteUrls(undefined)).toEqual([]);
    const s = parseBackupStatus('{"lastBackupAt":"2027-06-22T02:00:00Z","lastBackupBytes":123,"lastRestoreDrillAt":"bad"}', '/var/x.json');
    expect(s.lastBackupAt?.toISOString()).toBe('2027-06-22T02:00:00.000Z');
    expect(s.lastRestoreDrillAt).toBeNull();
    expect(s.lastBackupBytes).toBe(123);
  });
});

describe('on-call paging', () => {
  it('checks the contacts strictly and reads stored ones leniently', () => {
    expect(() => validatePager({ emails: [], whatsappNumbers: [], repeatMinutes: 15 })).toThrow(BadRequestException);
    expect(() => validatePager({ emails: ['ops@example.com'], whatsappNumbers: ['9876543210'], repeatMinutes: 15 })).toThrow(BadRequestException);
    expect(() => validatePager({ emails: ['ops@example.com'], whatsappNumbers: [], repeatMinutes: 2 })).toThrow(BadRequestException);
    expect(validatePager({ emails: [' ops@example.com '], whatsappNumbers: ['+919876543210'], repeatMinutes: 30 })).toEqual({ emails: ['ops@example.com'], whatsappNumbers: ['+919876543210'], repeatMinutes: 30 });
    expect(parsePager({ emails: ['x', 'ops@example.com'], repeatMinutes: 1 })).toEqual({ emails: ['ops@example.com'], whatsappNumbers: [], repeatMinutes: 15 });
  });

  function setup(opts: { maintenance?: number; alerts?: { id: string; key: string; title: string; observed: string; actionUrl: string | null; pageCount: number }[]; claim?: number; template?: string }) {
    const sent: string[] = [];
    const prisma = {
      platformMaintenanceWindow: { count: jest.fn().mockResolvedValue(opts.maintenance ?? 0) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue({ value: { emails: ['ops@example.com'], whatsappNumbers: ['+919876543210'], repeatMinutes: 15 }, updatedAt: NOW }) },
      platformOpsAlert: { findMany: jest.fn().mockResolvedValue(opts.alerts ?? []), updateMany: jest.fn().mockResolvedValue({ count: opts.claim ?? 1 }) },
    };
    const env: Record<string, string> = { WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_ACCESS_TOKEN: 't', ...(opts.template ? { PLATFORM_ALERT_WHATSAPP_TEMPLATE: opts.template } : {}) };
    const config = { get: (k: string) => env[k] };
    const mail = { sendPlatformMail: jest.fn(async (a: { to: string; subject: string }) => void sent.push(`${a.to}|${a.subject}`)) };
    const pager = new OpsPagerService(prisma as never, config as never, mail as never);
    const wa = jest.fn().mockResolvedValue(undefined);
    (pager as unknown as { whatsapp: { sendAlert: jest.Mock; configured: () => boolean } }).whatsapp = { sendAlert: wa, configured: () => true };
    return { pager, prisma, sent, wa };
  }
  const alert = { id: 'a1', key: 'site_down:app', title: 'app is not answering', observed: 'HTTP 502', actionUrl: '/operations', pageCount: 0 };

  it('pages an unacknowledged critical alert by email and WhatsApp, and says when it is a repeat', async () => {
    const { pager, sent, wa } = setup({ alerts: [{ ...alert, pageCount: 2 }], template: 'ops_alert' });
    const out = await pager.run(NOW);
    expect(out.paged).toHaveLength(1);
    expect(sent).toEqual(['ops@example.com|CRITICAL: app is not answering (page 3, still not acknowledged)']);
    expect(wa).toHaveBeenCalledWith('+919876543210', 'ops_alert', 'en', expect.stringContaining('page 3'), 'HTTP 502');
    expect(out.paged[0].results.find((r) => r.channel === 'whatsapp')).toEqual({ channel: 'whatsapp', to: '••••3210', ok: true });
  });

  it('only asks for alerts that are open (not acknowledged), critical and due again', async () => {
    const { pager, prisma } = setup({ alerts: [] });
    await pager.run(NOW);
    expect(prisma.platformOpsAlert.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'OPEN', severity: 'CRITICAL', OR: [{ lastPagedAt: null }, { lastPagedAt: { lte: new Date(NOW.getTime() - 15 * 60_000) } }] } }));
  });

  it('is quiet during a platform-wide maintenance window, and never pages an alert another worker claimed', async () => {
    const quietRun = setup({ maintenance: 1, alerts: [alert] });
    expect(await quietRun.pager.run(NOW)).toEqual({ quiet: true, paged: [] });
    expect(quietRun.sent).toEqual([]);
    const claimed = setup({ alerts: [alert], claim: 0 });
    expect((await claimed.pager.run(NOW)).paged).toEqual([]);
    expect(claimed.sent).toEqual([]);
  });

  it('sends email only, and says why, until the WhatsApp template is set', async () => {
    const { pager, wa } = setup({ alerts: [alert] });
    const out = await pager.run(NOW);
    expect(wa).not.toHaveBeenCalled();
    expect(out.paged[0].results).toEqual([
      { channel: 'email', to: 'ops@example.com', ok: true },
      { channel: 'whatsapp', to: '••••3210', ok: false, error: expect.stringContaining('PLATFORM_ALERT_WHATSAPP_TEMPLATE') },
    ]);
  });
});

describe('minimum app versions', () => {
  it('accepts x.y.z or empty, and compares versions numerically', () => {
    expect(validateMinVersions({ android: '2.10.0', ios: '', desktop: null })).toEqual({ android: '2.10.0', ios: null, desktop: null });
    expect(() => validateMinVersions({ android: 'v2' })).toThrow(BadRequestException);
    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0+abc', '1.0.0')).toBe(0);
  });
});
