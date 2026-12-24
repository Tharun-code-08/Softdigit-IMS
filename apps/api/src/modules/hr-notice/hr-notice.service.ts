import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type HrChange } from '../employees/hr-history';
import { lockHrSetup } from '../hr-setup/hr-setup-changes';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { NoticeDraftDto, NoticeDto, NoticeOverviewDto, NoticeText, PublishNoticeDto, SaveNoticeDraftDto } from './hr-notice.dto';
import { alreadyAnswered, alreadyComing, badFirstDay, changedMeanwhile, draftExists, noDraft, notFinished, noticeNotFound, noticeStarted } from './notice-refusals';
import { isPublished, type PublishedNotice } from './notice-state';

type Tx = Prisma.TransactionClient;
const WITH_NAMES = { publishedBy: { select: { name: true } }, editedBy: { select: { name: true } } } satisfies Prisma.HrNoticeInclude;
type NoticeRow = Prisma.HrNoticeGetPayload<{ include: typeof WITH_NAMES }>;
type PublishedRow = NoticeRow & PublishedNotice;

/** The text of the privacy notice: one draft, and the versions made of it. A published text never changes. */
@Injectable()
export class HrNoticeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async overview(user: RequestUser): Promise<NoticeOverviewDto> {
    const companyId = requireCompanyId(user);
    const [today, rows] = await Promise.all([
      companyToday(this.prisma, companyId),
      this.prisma.hrNotice.findMany({ where: { companyId }, orderBy: [{ validFrom: 'desc' }, { version: 'desc' }], include: WITH_NAMES }),
    ]);
    const versions = rows.filter(isPublished) as PublishedRow[];
    const [current, ...earlier] = versions.filter(({ validFrom }) => validFrom <= today);
    const draft = rows.find((row) => !isPublished(row));
    const coming = versions.find(({ validFrom }) => validFrom > today);
    return { draft: draft ? shownDraft(draft) : null, current: current ? shown(current) : null, coming: coming ? shown(coming) : null, earlier: earlier.map(shown) };
  }

  /** Nobody sees the draft before it is published, so it leaves no line in the history. */
  async saveDraft(user: RequestUser, { version, ...text }: SaveNoticeDraftDto): Promise<NoticeDraftDto> {
    return this.change(user, async (tx, companyId) => {
      const draft = await this.draft(tx, companyId);
      assertSame(draft, version);
      if (draft && isSameText(draft, text)) return shownDraft(draft);
      const edited = { ...textOf(text), edit: await nextEdit(tx, companyId), editedAt: new Date(), editedById: user.id };
      return shownDraft(
        draft ? await tx.hrNotice.update({ where: { id: draft.id }, data: edited, include: WITH_NAMES }) : await tx.hrNotice.create({ data: { ...edited, companyId }, include: WITH_NAMES }),
      );
    });
  }

  async publish(user: RequestUser, { from, version }: PublishNoticeDto): Promise<NoticeDto> {
    const notice = await this.change(user, async (tx, companyId, today) => {
      const draft = await this.draft(tx, companyId);
      if (!draft) throw noDraft();
      assertSame(draft, version);
      assertFinished(draft);
      const validFrom = parseDay(from);
      if (validFrom < today || validFrom > yearAfter(today)) throw badFirstDay();
      const coming = await this.coming(tx, companyId, today);
      if (coming) throw alreadyComing(coming.version);

      const last = (await tx.hrNotice.findFirst({ where: { companyId, version: { not: null } }, orderBy: { version: 'desc' } })) as PublishedNotice | null;
      const sameBankText = last !== null && last.bankText === draft.bankText && last.bankTextTamil === draft.bankTextTamil;
      const notice = await tx.hrNotice.update({
        where: { id: draft.id },
        data: { version: (last?.version ?? 0) + 1, bankVersion: (last?.bankVersion ?? 0) + (sameBankText ? 0 : 1), validFrom, publishedAt: new Date(), publishedById: user.id },
        include: WITH_NAMES,
      });
      await recordHrChange(tx, user, { action: 'NOTICE_PUBLISHED', changes: about(notice as PublishedRow) });
      return shown(notice as PublishedRow);
    });
    await this.log(user, 'NOTICE_PUBLISHED', notice);
    return notice;
  }

  /** A version that has not started becomes the draft again. Its number and its bank version are given once more later. */
  async takeBack(user: RequestUser, id: string): Promise<NoticeDraftDto> {
    const { draft, before } = await this.change(user, async (tx, companyId, today) => {
      const notice = await tx.hrNotice.findFirst({ where: { id, companyId, version: { not: null } }, include: WITH_NAMES });
      if (!notice) throw noticeNotFound();
      const before = notice as PublishedRow;
      if (before.validFrom <= today) throw noticeStarted();
      const other = await this.draft(tx, companyId);
      if (other && [other.text, other.textTamil, other.bankText, other.bankTextTamil].some(Boolean)) throw draftExists();
      if (await tx.hrNoticeAnswer.count({ where: { companyId, noticeId: id } })) throw alreadyAnswered();

      const edit = await nextEdit(tx, companyId);
      if (other) await tx.hrNotice.delete({ where: { id: other.id } });
      const draft = await tx.hrNotice.update({
        where: { id },
        data: { version: null, bankVersion: null, validFrom: null, publishedAt: null, publishedById: null, edit, editedAt: new Date(), editedById: user.id },
        include: WITH_NAMES,
      });
      await recordHrChange(tx, user, { action: 'NOTICE_TAKEN_BACK', changes: about(before).map(({ field, to }) => ({ field, from: to, to: null })) });
      return { draft: shownDraft(draft), before: shown(before) };
    });
    await this.log(user, 'NOTICE_TAKEN_BACK', before);
    return draft;
  }

  /** One change at a time in a company, so that what was checked still holds when it is written. */
  private async change<T>(user: RequestUser, work: (tx: Tx, companyId: string, today: Date) => Promise<T>): Promise<T> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    return this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'notice');
      return work(tx, companyId, await companyToday(tx, companyId));
    });
  }

  private draft(tx: Tx, companyId: string): Promise<NoticeRow | null> {
    return tx.hrNotice.findFirst({ where: { companyId, version: null }, include: WITH_NAMES });
  }

  private async coming(tx: Tx, companyId: string, today: Date): Promise<PublishedNotice | null> {
    return (await tx.hrNotice.findFirst({ where: { companyId, version: { not: null }, validFrom: { gt: today } } })) as PublishedNotice | null;
  }

  private log(user: RequestUser, event: 'NOTICE_PUBLISHED' | 'NOTICE_TAKEN_BACK', { id, version, from }: NoticeDto) {
    return this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_NOTICE', entityId: id, newValues: { event, version, from } });
  }
}

/** One more than any row of the company has, also a published one: a form that was opened with an old draft never fits a new one. */
async function nextEdit(tx: Tx, companyId: string): Promise<number> {
  const { _max } = await tx.hrNotice.aggregate({ where: { companyId }, _max: { edit: true } });
  return (_max.edit ?? 0) + 1;
}

/** Not checked for a form that sends no version. */
function assertSame(draft: NoticeRow | null, version: number | null | undefined) {
  if (version === undefined || version === (draft?.edit ?? null)) return;
  throw changedMeanwhile(draft?.editedBy?.name ?? null, draft?.editedAt ?? null);
}

/** Everything a notice needs. A field is named, so the page can show the sentence beside it. */
function assertFinished({ text, textTamil, bankText, bankTextTamil, contactName, contactReach }: NoticeText) {
  if (!text) throw notFinished('text', 'Write the notice.');
  if (!bankText) throw notFinished('bankText', 'Write what the bank account is used for.');
  if (textTamil && !bankTextTamil) throw notFinished('bankTextTamil', 'The notice is in Tamil too, so this text is needed in Tamil.');
  if (bankTextTamil && !textTamil) throw notFinished('textTamil', 'The bank text is in Tamil too, so the notice is needed in Tamil.');
  if (!contactName) throw notFinished('contactName', 'Enter who people can talk to.');
  if (!contactReach) throw notFinished('contactReach', 'Enter a phone number or an email address.');
  const open = Object.entries({ text, textTamil, bankText, bankTextTamil, contactName, contactReach }).find(([, value]) => value?.includes('[['));
  if (open) throw notFinished(open[0], 'Fill in the places in [[ ]] first.');
}

const textOf = ({ text, textTamil, bankText, bankTextTamil, contactName, contactReach }: NoticeText): NoticeText => ({ text, textTamil, bankText, bankTextTamil, contactName, contactReach });
const isSameText = (a: NoticeText, b: NoticeText) => JSON.stringify(textOf(a)) === JSON.stringify(textOf(b));
const yearAfter = (day: Date) => new Date(Date.UTC(day.getUTCFullYear() + 1, day.getUTCMonth(), day.getUTCDate()));

const about = ({ version, validFrom }: PublishedNotice): (HrChange & { to: string })[] => [
  { field: 'version', from: null, to: String(version) },
  { field: 'from', from: null, to: formatDay(validFrom) },
];
const shownDraft = (draft: NoticeRow): NoticeDraftDto => ({ ...textOf(draft), version: draft.edit });
const shown = (notice: PublishedRow): NoticeDto => ({
  id: notice.id, ...textOf(notice), version: notice.version, bankVersion: notice.bankVersion, from: formatDay(notice.validFrom),
  publishedBy: notice.publishedBy?.name ?? null, publishedAt: notice.publishedAt.toISOString(),
});
