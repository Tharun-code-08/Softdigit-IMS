import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../prisma/prisma.service';
import type { OutsideChecksService } from './outside-checks.service';
import { parsePhoneSwitches, phoneOffFor, phoneSwitchRows, validatePhoneSwitches } from './phone-switches';
import { MIN_VERSIONS_KEY, PHONE_SWITCHES_KEY, PlatformReleasesService } from './platform-releases.service';

describe('phone app switches', () => {
  const switches = parsePhoneSwitches({ assistant: { below: '1.3.0' }, pos: { below: null } });

  it('names what is off for a build, in the fixed order', () => {
    expect(phoneOffFor(switches, '1.2.9+7')).toEqual(['pos', 'assistant']);
    expect(phoneOffFor(switches, '1.3.0')).toEqual(['pos']);
    expect(phoneOffFor(switches, '2.0.0')).toEqual(['pos']);
    expect(phoneOffFor({}, '1.0.0')).toEqual([]);
  });

  it('counts a version that cannot be read as older than any', () => {
    for (const version of [null, '1.2', 'dev']) expect(phoneOffFor(switches, version)).toEqual(['pos', 'assistant']);
  });

  it('reads stored settings leniently', () => {
    expect(parsePhoneSwitches(null)).toEqual({});
    expect(parsePhoneSwitches({ unknown: { below: null }, pos: true, quotations: { below: 'soon' }, 'sign-up': {} })).toEqual({ 'sign-up': { below: null } });
  });

  it('takes one row for each section to switch off', () => {
    const value = validatePhoneSwitches([{ section: 'sign-up', below: '' }, { section: 'pos', below: '1.0.0' }]);
    expect(phoneSwitchRows(value)).toEqual([{ section: 'pos', below: '1.0.0' }, { section: 'sign-up', below: null }]);
    for (const rows of [[{ section: 'till' }], [{ section: 'pos' }, { section: 'pos' }], [{ section: 'pos', below: '2' }]]) {
      expect(() => validatePhoneSwitches(rows)).toThrow('not valid');
    }
  });
});

describe('the rules phone requests are held to', () => {
  const none = { min: { android: null, ios: null, desktop: null }, switches: {} };
  const stored: Record<string, unknown> = { [MIN_VERSIONS_KEY]: { android: '1.0.0' }, [PHONE_SWITCHES_KEY]: { pos: { below: null } } };
  const read = { min: { android: '1.0.0', ios: null, desktop: null }, switches: { pos: { below: null } } };
  const findUnique = jest.fn();
  const service = () => new PlatformReleasesService({ systemSetting: { findUnique } } as unknown as PrismaService, {} as ConfigService, {} as OutsideChecksService);
  beforeEach(() => findUnique.mockReset().mockImplementation(async ({ where }: { where: { key: string } }) => ({ value: stored[where.key] })));

  it('are read once for a while, and again after a change', async () => {
    const releases = service();
    expect(await releases.phoneRules(1_000)).toEqual(read);
    await releases.phoneRules(2_000);
    expect(findUnique).toHaveBeenCalledTimes(2);
    await releases.phoneRules(60_000);
    expect(findUnique).toHaveBeenCalledTimes(4);
    releases.forgetPhoneRules();
    await releases.phoneRules(60_001);
    expect(findUnique).toHaveBeenCalledTimes(6);
  });

  it('never fail: what was read last stands, and nothing is asked for at once again', async () => {
    const releases = service();
    findUnique.mockRejectedValue(new Error('database away'));
    expect(await releases.phoneRules(1_000)).toEqual(none);
    await releases.phoneRules(1_001);
    expect(findUnique).toHaveBeenCalledTimes(2);
    findUnique.mockImplementation(async ({ where }: { where: { key: string } }) => ({ value: stored[where.key] }));
    expect(await releases.phoneRules(60_000)).toEqual(read);
    findUnique.mockRejectedValue(new Error('database away'));
    expect(await releases.phoneRules(120_000)).toEqual(read);
  });
});
