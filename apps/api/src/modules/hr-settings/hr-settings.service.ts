import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type HrCompanyRule } from '@prisma/client';
import { assertHrCode } from '../../common/auth/hr-door.service';
import { HrOffice, hrRefusal } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type HrChange, type SetupAction } from '../employees/hr-history';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { about, BEHIND_AN_IMPORT, lockHrSetup } from '../hr-setup/hr-setup-changes';
import { assertOpenDay, refused } from '../hr-setup/refusals';
import { newestFirst, versionOn } from '../hr-setup/shift-times';
import { finishedMonths } from '../payroll/finished-months';
import { dayBefore, formatDay, parseDay } from '../payroll/pay-lines';
import { checkedPayMonth, monthsLater } from '../payroll/pay-months';
import { COMPANY_RULES, RULE_KEYS, RULE_RIGHTS, ruleOn, type RuleKey, type RuleValues } from './company-rules';
import { possibleContacts, type HrContact } from './hr-contact';
import type { HrSettingDto, HrSettingLineDto, SetHrSettingDto } from './hr-settings.dto';
import { NO_LONGER_HERE, RULE_FORMS, type Names } from './rule-values';

type Tx = Prisma.TransactionClient;
type Value = RuleValues[RuleKey];

const EARLIER = 20;

/** The settings of HR for the whole company. Each change is a line with a first day, so days before keep what held then. */
@Injectable()
export class HrSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** The settings that the company has and this person may see. */
  async list(user: RequestUser): Promise<HrSettingDto[]> {
    const companyId = requireCompanyId(user);
    const has = await Promise.all(RULE_KEYS.map((key) => this.has(companyId, key)));
    const keys = RULE_KEYS.filter((key, i) => has[i] && holds(user, key, 'see'));
    if (!keys.length) throw missingRight();
    return this.show(companyId, keys);
  }

  contacts(user: RequestUser): Promise<HrContact[]> {
    return possibleContacts(this.prisma, requireCompanyId(user));
  }

  async set(user: RequestUser, sentKey: string, dto: SetHrSettingDto): Promise<HrSettingDto> {
    const { companyId, key } = await this.settingToChange(user, sentKey);
    const from = parseDay(dto.from);
    const value: Value = await RULE_FORMS[key].check(dto.value, { prisma: this.prisma, companyId, from });
    const needed = needsOf(key, value);
    if (needed && !(await this.hrOffice.has(companyId, needed))) throw refused('value', 'Month close is not switched on for your company, so the days cannot come from there.');
    const { starts } = COMPANY_RULES[key];
    const startsNow = starts === 'NOW';
    return this.change(user, companyId, key, 'SETTING_SET', dto, async (tx, today) => {
      if (startsNow && from.getTime() !== today.getTime()) throw refused('from', 'This setting always starts today. Choose today.');
      if (starts === 'MONTH') assertFirstOfMonth(dto.from, today, (await finishedMonths(tx, companyId)).at(-1));
      else assertOpenDay('from', dto.from, today, today);

      const lines = await tx.hrCompanyRule.findMany({ where: { companyId, key } });
      // There only when the company went to a time zone further west; a setting that always starts today has no coming change.
      const ahead = newestFirst(lines).find(({ validFrom }) => startsNow && validFrom > today);
      const before = ruleOn(lines, key, ahead?.validFrom ?? from);
      const same = lines.find(({ validFrom }) => validFrom.getTime() === from.getTime());
      // For a later day the same value is a change: what holds before that day can still become another one.
      if (!ahead && kept(key, value) === kept(key, before) && (same ? same.reason === dto.reason : from.getTime() === today.getTime())) return [];
      if (ahead) await tx.hrCompanyRule.deleteMany({ where: { companyId, key, validFrom: { gt: today } } });
      const line = { value: value ?? Prisma.JsonNull, reason: dto.reason, setById: user.id, setAt: new Date() };
      // A second line for the same day replaces the first one.
      await tx.hrCompanyRule.upsert({ where: { companyId_key_validFrom: { companyId, key, validFrom: from } }, create: { ...line, companyId, key, validFrom: from }, update: line });
      return [valueChange(key, before, value), { field: 'from', from: null, to: dto.from }];
    });
  }

  /** Only a line that has not started: phones and people were treated by the others. */
  async takeBack(user: RequestUser, sentKey: string, id: string, version?: number): Promise<HrSettingDto> {
    const { companyId, key } = await this.settingToChange(user, sentKey);
    return this.change(user, companyId, key, 'SETTING_TAKEN_BACK', { version }, async (tx, today) => {
      const lines = await tx.hrCompanyRule.findMany({ where: { companyId, key } });
      const line = lines.find((one) => one.id === id);
      if (!line) throw new NotFoundException('This change was not found. It may have been taken back already.');
      // A finished run of a month that lies ahead was made with it.
      const lastFinished = COMPANY_RULES[key].starts === 'MONTH' ? (await finishedMonths(tx, companyId)).at(-1) : undefined;
      if (line.validFrom <= today || (lastFinished && line.validFrom <= lastFinished)) throw new ConflictException({ message: 'This setting has started. Set another one from today or a later day instead.', code: 'SETTING_HAS_STARTED' });
      await tx.hrCompanyRule.delete({ where: { id } });
      const instead = ruleOn(lines.filter((one) => one !== line), key, line.validFrom);
      return [valueChange(key, line.value as Value, instead), { field: 'from', from: formatDay(line.validFrom), to: null }];
    });
  }

  /** Whether the company has this setting: one that came with a switch is there only with it. */
  private async has(companyId: string, key: RuleKey): Promise<boolean> {
    const { feature } = COMPANY_RULES[key];
    return !feature || this.hrOffice.has(companyId, feature);
  }

  /** The setting behind an address, once this person may change it. */
  private async settingToChange(user: RequestUser, sentKey: string): Promise<{ companyId: string; key: RuleKey }> {
    const key = RULE_KEYS.find((one) => one === sentKey);
    if (!key) throw unknownSetting();
    const companyId = requireCompanyId(user);
    const { part, whoMayChange, needsCode } = COMPANY_RULES[key];
    const rules = await this.hrOffice.rulesFor(user);
    if (part === 'PEOPLE') rules.assertMayChangePeople();
    if (!(await this.has(companyId, key))) throw unknownSetting();
    if (!holds(user, key, 'change')) throw missingRight();
    if (whoMayChange === 'OWNER' && !rules.isOwner) throw hrRefusal('OWNER_ONLY', 'Only the Owner can change this setting.');
    if (needsCode) assertHrCode(user);
    return { companyId, key };
  }

  /** One change at a time for a setting, with its line in the history. `work` says what changed; nothing: then nothing is written. */
  private async change(
    user: RequestUser, companyId: string, key: RuleKey, action: SetupAction, { version, reason }: { version?: number; reason?: string },
    work: (tx: Tx, today: Date) => Promise<HrChange[]>,
  ): Promise<HrSettingDto> {
    const changes = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, `setting:${key}`);
      // Each of these is checked against the others, so two of them never change at the same moment.
      if (BELONG_TOGETHER.includes(key)) await lockHrSetup(tx, companyId, 'setting:days');
      await assertUnchanged(tx, version, await tx.hrSettingVersion.findUnique({ where: { companyId_key: { companyId, key } } }));
      const today = await companyToday(tx, companyId);
      const changes = await work(tx, today);
      if (!changes.length) return changes;
      // Looked at with the new value in place. A refusal takes it back.
      await RULE_FORMS[key].assertMayChange?.(tx, companyId, today);
      const change = { changedById: user.id, changedAt: new Date() };
      await tx.hrSettingVersion.upsert({ where: { companyId_key: { companyId, key } }, create: { ...change, companyId, key, version: 1 }, update: { ...change, version: { increment: 1 } } });
      await recordHrChange(tx, user, { action, changes: [about('setting', key), ...changes], reason });
      return changes;
    }, BEHIND_AN_IMPORT);
    // Without the reason, which stands in the history.
    if (changes.length) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_SETTING', entityId: companyId, newValues: { event: action, setting: key, changes } });
    return (await this.show(companyId, [key]))[0];
  }

  private async show(companyId: string, keys: RuleKey[]): Promise<HrSettingDto[]> {
    // Before the lines: when somebody changes one between the two reads, the page has an old number and must reload.
    const versions = await this.prisma.hrSettingVersion.findMany({ where: { companyId } });
    const [lines, today, possible, closed] = await Promise.all([
      this.prisma.hrCompanyRule.findMany({ where: { companyId, key: { in: keys } } }),
      companyToday(this.prisma, companyId),
      possibleContacts(this.prisma, companyId),
      Promise.all(keys.map((key) => RULE_FORMS[key].isClosed?.(this.prisma, companyId))),
    ]);
    const names = await this.namesOf(lines.flatMap(({ key, value, setById }) => (key === 'HR_CONTACT' && typeof value === 'string' ? [setById, value] : [setById])));
    return keys.map((key, place) => {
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
        whoMayChange: closed[place] ? 'NOBODY' : COMPANY_RULES[key].whoMayChange,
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

const unknownSetting = () => new NotFoundException({ message: 'There is no such setting.', code: 'SETTING_UNKNOWN' });
/** As the guard of the addresses says it, which lets in whoever has the right to one of the settings. */
const missingRight = () => new ForbiddenException('Missing permission');
const holds = (user: RequestUser, key: RuleKey, to: 'see' | 'change') => holdsPermission(user.permissions ?? [], RULE_RIGHTS[COMPANY_RULES[key].part][to]);

/** `lastFinished`: the last month with a finished run of the new payroll. Until there is one, a month that is over can still get another value. */
function assertFirstOfMonth(from: string, today: Date, lastFinished: Date | undefined) {
  const notBefore = lastFinished ? [monthsLater(dayBefore(today), 1), monthsLater(lastFinished, 1)] : [];
  checkedPayMonth('from', from.slice(0, 7), today, ...notBefore);
  if (!from.endsWith('-01')) throw refused('from', 'Choose the first day of a month.');
}

/** Also when both are the same: a line that is replaced or taken back stands only in the history. */
const valueChange = (key: RuleKey, from: Value, to: Value): HrChange => ({ field: RULE_FORMS[key].field, from: kept(key, from), to: kept(key, to) });
const kept = <K extends RuleKey>(key: K, value: RuleValues[K]): string | null => (value === null ? null : (RULE_FORMS[key].kept?.(value) ?? String(value)));

const BELONG_TOGETHER: readonly RuleKey[] = ['DAYS_FROM', 'CLOSE_FROM', 'PAY_DAY'];

const needsOf = <K extends RuleKey>(key: K, value: RuleValues[K]) => RULE_FORMS[key].needs?.(value) ?? null;
const inWords = <K extends RuleKey>(key: K, value: RuleValues[K], names: Names): string => RULE_FORMS[key].text(value, names);

const shownLine = <K extends RuleKey>(key: K, { id, value, validFrom, setById, reason }: HrCompanyRule, names: Names): HrSettingLineDto => ({
  id, value, text: inWords(key, value as RuleValues[K], names), from: formatDay(validFrom), by: names.get(setById) ?? NO_LONGER_HERE, reason,
});
