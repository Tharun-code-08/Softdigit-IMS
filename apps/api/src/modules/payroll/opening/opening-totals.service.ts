import { ConflictException, Injectable } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { assertPayShown, isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { HrOffice, type HrRules, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { checkAgain, FROM_A_FILE, hasErrors, keyUsed, type Sheet, sheetOf, type Upload } from '../../../common/spreadsheets/list-file';
import type { RequestUser } from '../../../common/types/request-user';
import { getIdempotentResult, setIdempotentResult } from '../../../common/utils/idempotency';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { changedFields, recordHrChanges } from '../../employees/hr-history';
import { noEmployee } from '../../hr-job/job-refusals';
import { loadLawValues } from '../../hr-settings/law-values';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';
import { BEHIND_AN_IMPORT, lockHrSetup, PATIENT } from '../../hr-setup/hr-setup-changes';
import { refused } from '../../hr-setup/refusals';
import { formatDay } from '../pay-lines';
import { checkedPayMonth, monthInWords, monthText, setupMonth } from '../pay-months';
import { firstPayMonth, tellsEverybody } from '../setup/setup.loader';
import type { CheckedTotalsDto, OpeningTotalsDto, OpeningTotalsQuery, PersonTotalsDto, SavedTotalsDto, SaveTotalsDto, SetTotalsDto } from './opening-totals.dto';
import { belongsInTotals, checkTotals, type Totals, TOTALS_FIELDS, whyNoTotals, wrongTotals } from './totals-check';
import { totalsSpan } from './totals-span';
import { totalsTemplate } from './totals-template';
import { loadTotalsPeople, totalsFor, type TotalsStaff } from './totals.loader';

type Tx = Prisma.TransactionClient;
type Sent = { sheet: Sheet; checksum: string };

/** So long the same request gives the same answer. */
const KEPT_SECONDS = 7 * 24 * 60 * 60;
const scopeOf = (companyId: string) => `hr-opening-totals:${companyId}`;

const inWriting = (totals: Totals | null) => Object.fromEntries(TOTALS_FIELDS.map((field) => [field, totals?.[field]?.toFixed(2) ?? null])) as Record<keyof Totals, string | null>;

/** What each person was paid before the first month of the new payroll: typed in for one, or for many from an Excel file, which is never kept. */
@Injectable()
export class OpeningTotalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async list(user: RequestUser, { firstMonth: asked, show }: OpeningTotalsQuery): Promise<OpeningTotalsDto> {
    const companyId = requireCompanyId(user);
    const firstMonth = await monthOf(this.prisma, companyId, asked);
    const rules = await this.hrOffice.rulesFor(user);
    const people = (await loadTotalsPeople(this.prisma, companyId)).filter((person) => !isPayHiddenFrom(user, person) && belongsInTotals(person, firstMonth));
    const missing = people.filter((person) => !totalsFor(person, firstMonth));
    const { until, fields } = totalsSpan(firstMonth);
    return {
      firstMonth: monthText(firstMonth), until: formatDay(until), fields, missing: missing.length, tellsAll: await tellsEverybody(this.prisma, user, companyId),
      people: (show === 'missing' ? missing : people).map((person) => shown(user, rules, person, firstMonth)),
    };
  }

  /** `month`: for the name of the file. */
  async template(user: RequestUser, asked: string): Promise<{ month: string; file: Buffer }> {
    const companyId = requireCompanyId(user);
    const firstMonth = await monthOf(this.prisma, companyId, asked);
    const rules = await this.hrOffice.rulesFor(user);
    const people = (await loadTotalsPeople(this.prisma, companyId)).filter((person) => !isPayHiddenFrom(user, person) && !rules.isOwn(person) && belongsInTotals(person, firstMonth));
    return { month: monthText(firstMonth), file: totalsTemplate(firstMonth, people) };
  }

  async check(user: RequestUser, file: Upload | undefined, asked: string): Promise<CheckedTotalsDto> {
    return (await checkedFile(this.prisma, user, await this.hrOffice.rulesFor(user), sheetOf(file), asked)).result;
  }

  async save(user: RequestUser, file: Upload | undefined, { firstMonth: asked, checked, key }: SaveTotalsDto): Promise<SavedTotalsDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const sent = sheetOf(file);
    const { saved, isNew } = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'openingTotals');
      const before = await getIdempotentResult<SavedTotalsDto & { checksum: string }>(tx, key, scopeOf(companyId));
      if (before) {
        if (before.checksum !== sent.checksum) throw keyUsed();
        return { saved: { people: before.people, changed: before.changed }, isNew: false };
      }
      const { result, people, staff, firstMonth } = await checkedFile(tx, user, rules, sent, asked);
      if (result.checked !== checked) throw checkAgain(result);
      if (result.errors) throw hasErrors();
      const byId = new Map(staff.map((person) => [person.id, person]));
      const changed = await writeTotals(tx, user, firstMonth, people.map(({ employeeId, totals }) => ({ person: byId.get(employeeId)!, totals })), FROM_A_FILE);
      const saved = { people: people.length, changed };
      await setIdempotentResult(tx, key, { ...saved, checksum: sent.checksum }, user.id, scopeOf(companyId), KEPT_SECONDS);
      return { saved, isNew: true };
    }, PATIENT);
    if (isNew) await this.log(user, saved);
    return saved;
  }

  /** Typed in for one person. */
  async set(user: RequestUser, employeeId: string, { firstMonth: asked, version, ...typed }: SetTotalsDto): Promise<PersonTotalsDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const { person, firstMonth, changed } = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'openingTotals');
      const firstMonth = await monthOf(tx, companyId, asked);
      const [before] = await loadTotalsPeople(tx, companyId, employeeId);
      if (!before) throw noEmployee();
      assertPayShown(user, before);
      rules.assertNotOwn(before);
      const why = whyNoTotals(before, firstMonth);
      if (why) throw new ConflictException({ message: why, code: 'NOT_HERE_THEN' });
      await assertUnchanged(tx, version, before.saved);
      const changed = await writeTotals(tx, user, firstMonth, [{ person: before, totals: totalsOf(typed, firstMonth) }]);
      const [person] = await loadTotalsPeople(tx, companyId, employeeId);
      return { person, firstMonth, changed };
    }, BEHIND_AN_IMPORT);
    if (changed) await this.log(user, { people: 1, changed }, employeeId);
    return shown(user, rules, person, firstMonth);
  }

  /** Counts, never amounts: those are in the HR history only. */
  private log(user: RequestUser, counts: SavedTotalsDto, entityId?: string) {
    return this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_OPENING_TOTALS', entityId, newValues: { event: 'PAY_OPENING_SET', ...counts } });
  }
}

/** The first month that totals are about: after the start that of the company, and before it the one that is asked for. */
async function monthOf(db: Tx, companyId: string, asked: string | undefined): Promise<Date> {
  const started = await firstPayMonth(db, companyId);
  if (!started) {
    const today = await companyToday(db, companyId);
    return asked === undefined ? setupMonth(null, today) : checkedPayMonth('firstMonth', asked, today);
  }
  if (asked === undefined || asked === monthText(started)) return started;
  throw new ConflictException({ message: `The new payroll starts in ${monthInWords(started)}. The totals go up to the day before.`, code: 'OTHER_FIRST_MONTH' });
}

/** Every problem of every row, the totals as they would be saved, and everybody in the company. */
async function checkedFile(db: Tx, user: RequestUser, rules: HrRules, { sheet, checksum }: Sent, asked: string) {
  const companyId = requireCompanyId(user);
  const firstMonth = await monthOf(db, companyId, asked);
  const [law, staff] = [await loadLawValues(db), await loadTotalsPeople(db, companyId)];
  const people = staff.map((person) => ({ ...person, isHidden: isPayHiddenFrom(user, person) }));
  const own = staff.filter((person) => rules.isOwn(person)).map(({ id }) => id);
  return { ...checkTotals(sheet, checksum, { firstMonth, law, people, own, tellsTaxFree: isOwnerOrHr(user) }), staff, firstMonth };
}

function shown(user: RequestUser, rules: HrRules, person: TotalsStaff, firstMonth: Date): PersonTotalsDto {
  const { id, name, employeeCode, saved } = person;
  const mayChange = holdsPermission(user.permissions ?? [], 'payroll:manage') && !rules.isOwn(person) && !user.apiKeyId && !user.supportSessionId;
  const totals = totalsFor(person, firstMonth);
  return { employee: { id, name, employeeCode }, mayChange, version: saved?.version ?? 0, totals: totals && (inWriting(totals) as PersonTotalsDto['totals']) };
}

/** What was typed for one person, or a refusal that names the field. */
function totalsOf(typed: Record<keyof Totals, string | null>, firstMonth: Date): Totals {
  const { fields } = totalsSpan(firstMonth);
  const totals = Object.fromEntries(TOTALS_FIELDS.map((field) => [field, typed[field] === null ? null : new Prisma.Decimal(typed[field])])) as Totals;
  const extra = TOTALS_FIELDS.find((field) => !fields.includes(field) && totals[field]?.gt(0));
  if (extra) throw refused(extra, `With ${monthInWords(firstMonth)} as the first month this is not asked for.`);
  const [wrong] = wrongTotals(totals);
  if (wrong) throw refused(wrong.field, wrong.text);
  return totals;
}

/** Writes what differs from what is here, with a line in the history for each person. Answers for how many people. */
async function writeTotals(tx: Tx, user: RequestUser, firstMonth: Date, rows: { person: TotalsStaff; totals: Totals }[], reason?: string): Promise<number> {
  const companyId = requireCompanyId(user);
  const month = monthText(firstMonth);
  const changed = rows.flatMap(({ person, totals }) => {
    const { saved } = person;
    const before = saved && monthText(saved.firstMonth);
    const amounts = changedFields(inWriting(saved), inWriting(totals), TOTALS_FIELDS);
    // The first month always stands first: the amounts mean nothing without it.
    return before !== month || amounts.length ? [{ employeeId: person.id, totals, changes: [{ field: 'firstMonth', from: before === month ? null : before, to: month }, ...amounts] }] : [];
  });
  for (const { employeeId, totals } of changed) {
    const row = { ...totals, firstMonth, changedById: user.id, changedAt: new Date() };
    await tx.hrOpeningTotals.upsert({ where: { employeeId }, create: { ...row, employeeId, companyId, version: 1 }, update: { ...row, version: { increment: 1 } } });
  }
  if (changed.length) await recordHrChanges(tx, user, { action: 'PAY_OPENING_SET', reason, people: changed.map(({ employeeId, changes }) => ({ employeeId, changes })) });
  return changed.length;
}
