import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type HrCompanyRule } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type HrChange, type SetupAction } from '../employees/hr-history';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { about, lockHrSetup } from '../hr-setup/hr-setup-changes';
import { assertOpenDay, refused } from '../hr-setup/refusals';
import { newestFirst, versionOn } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { COMPANY_RULES, RULE_KEYS, ruleOn, type RuleKey, type RuleValues } from './company-rules';
import { possibleContacts, type HrContact } from './hr-contact';
import type { HrSettingDto, HrSettingLineDto, SetHrSettingDto } from './hr-settings.dto';

type Tx = Prisma.TransactionClient;
type Value = RuleValues[RuleKey];
type Names = Map<string, string>;

const EARLIER = 20;
const NEW_PHONE_TEXT: Record<RuleValues['NEW_PHONE'], string> = {
  FLAG: 'Flag its check-ins until HR approves the phone',
  ACCEPT: 'Approve it at once and sign the old phone out',
};
const FORGOTTEN_TEXT: Record<RuleValues['FORGOTTEN_CHECK_OUT'], string> = {
  CLOSE: 'The day ends with the shift, and HR confirms the time',
  LEAVE_OPEN: 'The day stays open until HR enters the time',
};
const NO_LONGER_HERE = 'A former user';

/** The settings of HR for the whole company. Each change is a line with a first day, so days before keep what held then. */
@Injectable()
export class HrSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  list(user: RequestUser): Promise<HrSettingDto[]> {
    return this.show(requireCompanyId(user), RULE_KEYS);
  }

  contacts(user: RequestUser): Promise<HrContact[]> {
    return possibleContacts(this.prisma, requireCompanyId(user));
  }

  async set(user: RequestUser, sentKey: string, dto: SetHrSettingDto): Promise<HrSettingDto> {
    const key = knownKey(sentKey);
    const from = parseDay(dto.from);
    const companyId = await this.companyToChange(user);
    const value = await this.checkedValue(companyId, key, dto.value);
    return this.change(user, companyId, key, 'SETTING_SET', dto, async (tx, today) => {
      if (key === 'HR_CONTACT' && from.getTime() !== today.getTime()) throw refused('from', 'A contact person always starts today. Choose today.');
      assertOpenDay('from', dto.from, today, today);

      const lines = await tx.hrCompanyRule.findMany({ where: { companyId, key } });
      // There only when the company went to a time zone further west; a contact person has no coming change.
      const ahead = newestFirst(lines).find(({ validFrom }) => key === 'HR_CONTACT' && validFrom > today);
      const before = ruleOn(lines, key, ahead?.validFrom ?? from);
      const same = lines.find(({ validFrom }) => validFrom.getTime() === from.getTime());
      // For a later day the same value is a change: what holds before that day can still become another one.
      if (!ahead && value === before && (same ? same.reason === dto.reason : from.getTime() === today.getTime())) return [];
      if (ahead) await tx.hrCompanyRule.deleteMany({ where: { companyId, key, validFrom: { gt: today } } });
      const line = { value: value ?? Prisma.JsonNull, reason: dto.reason, setById: user.id, setAt: new Date() };
      // A second line for the same day replaces the first one.
      await tx.hrCompanyRule.upsert({ where: { companyId_key_validFrom: { companyId, key, validFrom: from } }, create: { ...line, companyId, key, validFrom: from }, update: line });
      return [valueChange(key, before, value), { field: 'from', from: null, to: dto.from }];
    });
  }

  /** Only a line that has not started: phones and people were treated by the others. */
  async takeBack(user: RequestUser, sentKey: string, id: string, version?: number): Promise<HrSettingDto> {
    const key = knownKey(sentKey);
    const companyId = await this.companyToChange(user);
    return this.change(user, companyId, key, 'SETTING_TAKEN_BACK', { version }, async (tx, today) => {
      const lines = await tx.hrCompanyRule.findMany({ where: { companyId, key } });
      const line = lines.find((one) => one.id === id);
      if (!line) throw new NotFoundException('This change was not found. It may have been taken back already.');
      if (line.validFrom <= today) throw new ConflictException({ message: 'This setting has started. Set another one from today or a later day instead.', code: 'SETTING_HAS_STARTED' });
      await tx.hrCompanyRule.delete({ where: { id } });
      const instead = ruleOn(lines.filter((one) => one !== line), key, line.validFrom);
      return [valueChange(key, line.value as Value, instead), { field: 'from', from: formatDay(line.validFrom), to: null }];
    });
  }

  private async companyToChange(user: RequestUser): Promise<string> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    return companyId;
  }

  /** One change at a time for a setting, with its line in the history. `work` says what changed; nothing: then nothing is written. */
  private async change(
    user: RequestUser, companyId: string, key: RuleKey, action: SetupAction, { version, reason }: { version?: number; reason?: string },
    work: (tx: Tx, today: Date) => Promise<HrChange[]>,
  ): Promise<HrSettingDto> {
    const changes = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, `setting:${key}`);
      await assertUnchanged(tx, version, await tx.hrSettingVersion.findUnique({ where: { companyId_key: { companyId, key } } }));
      const changes = await work(tx, await companyToday(tx, companyId));
      if (!changes.length) return changes;
      const change = { changedById: user.id, changedAt: new Date() };
      await tx.hrSettingVersion.upsert({ where: { companyId_key: { companyId, key } }, create: { ...change, companyId, key, version: 1 }, update: { ...change, version: { increment: 1 } } });
      await recordHrChange(tx, user, { action, changes: [about('setting', key), ...changes], reason });
      return changes;
    });
    // Without the reason, which only people with employee:write may read.
    if (changes.length) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_SETTING', entityId: companyId, newValues: { event: action, setting: key, changes } });
    return (await this.show(companyId, [key]))[0];
  }

  private async checkedValue(companyId: string, key: RuleKey, value: unknown): Promise<Value> {
    if (key === 'NEW_PHONE') {
      if (value !== 'FLAG' && value !== 'ACCEPT') throw refused('value', 'Choose FLAG or ACCEPT.');
      return value;
    }
    if (key === 'FORGOTTEN_CHECK_OUT') {
      if (value !== 'CLOSE' && value !== 'LEAVE_OPEN') throw refused('value', 'Choose CLOSE or LEAVE_OPEN.');
      return value;
    }
    if (key === 'CORRECTION_DAYS') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 31) throw refused('value', 'Enter a whole number from 1 to 31.');
      return value;
    }
    if (value === null) return null;
    const contact = (await possibleContacts(this.prisma, companyId)).find(({ userId }) => userId === value);
    if (!contact) throw new BadRequestException({ message: 'Choose the Owner or somebody who works for HR.', code: 'CONTACT_NOT_VALID', details: { field: 'value' } });
    return contact.userId;
  }

  private async show(companyId: string, keys: RuleKey[]): Promise<HrSettingDto[]> {
    // Before the lines: when somebody changes one between the two reads, the page has an old number and must reload.
    const versions = await this.prisma.hrSettingVersion.findMany({ where: { companyId } });
    const [lines, today, possible] = await Promise.all([
      this.prisma.hrCompanyRule.findMany({ where: { companyId, key: { in: keys } } }),
      companyToday(this.prisma, companyId),
      possibleContacts(this.prisma, companyId),
    ]);
    const names = await this.namesOf(lines.flatMap(({ key, value, setById }) => (key === 'HR_CONTACT' && typeof value === 'string' ? [setById, value] : [setById])));
    return keys.map((key) => {
      const own = newestFirst(lines.filter((line) => line.key === key));
      const now = versionOn(own, today);
      const value = ruleOn(own, key, today);
      const shown = (line: HrCompanyRule) => shownLine(key, line, names);
      return {
        key,
        version: versions.find((one) => one.key === key)?.version ?? 0,
        now: now ? shown(now) : { id: null, value, text: inWords(key, value, names), from: null, by: null, reason: null },
        coming: own.filter(({ validFrom }) => validFrom > today).reverse().map(shown),
        earlier: own.filter(({ validFrom }) => now && validFrom < now.validFrom).slice(0, EARLIER).map(shown),
        whoMayChange: COMPANY_RULES[key].whoMayChange,
        problem: key === 'HR_CONTACT' && value !== null && !possible.some(({ userId }) => userId === value) ? 'CONTACT_NOT_VALID' : null,
      };
    });
  }

  /** Also of people whose login here ended. The ids come from this company's own lines. */
  private async namesOf(ids: string[]): Promise<Names> {
    const users = await TenantContext.runWithSystemAccess(() => this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }));
    return new Map(users.map(({ id, name }) => [id, name]));
  }
}

function knownKey(key: string): RuleKey {
  const known = RULE_KEYS.find((one) => one === key);
  if (!known) throw new NotFoundException({ message: 'There is no such setting.', code: 'SETTING_UNKNOWN' });
  return known;
}

/** Also when both are the same: a line that is replaced or taken back stands only in the history. That shows the login behind "userId" by name. */
const valueChange = (key: RuleKey, from: Value, to: Value): HrChange => ({ field: key === 'HR_CONTACT' ? 'userId' : 'value', from: asText(from), to: asText(to) });
const asText = (value: Value) => (value === null ? null : String(value));

function inWords(key: RuleKey, value: Value, names: Names): string {
  if (key === 'NEW_PHONE') return NEW_PHONE_TEXT[value as RuleValues['NEW_PHONE']];
  if (key === 'FORGOTTEN_CHECK_OUT') return FORGOTTEN_TEXT[value as RuleValues['FORGOTTEN_CHECK_OUT']];
  if (key === 'CORRECTION_DAYS') return value === 1 ? '1 day back' : `${value} days back`;
  return value === null ? 'The Owner' : (names.get(String(value)) ?? NO_LONGER_HERE);
}

const shownLine = (key: RuleKey, { id, value, validFrom, setById, reason }: HrCompanyRule, names: Names): HrSettingLineDto => ({
  id, value, text: inWords(key, value as Value, names), from: formatDay(validFrom), by: names.get(setById) ?? NO_LONGER_HERE, reason,
});
