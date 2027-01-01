import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, type PayslipVersion, type Prisma } from '@prisma/client';
import { hasRealEmail } from '../../../common/auth/no-email';
import { assertPayShown } from '../../../common/auth/hidden-pay';
import { renderNoticeEmail } from '../../../common/mail/design/notice';
import { MailService } from '../../../common/mail/mail.service';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { type ZipEntry, zipOf } from '../../../common/utils/zip';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { type PayslipAction, recordHrChanges } from '../../employees/hr-history';
import { assertSignedIn } from '../../hr-setup/hr-attendance.guard';
import { monthInWords, monthText } from '../pay-months';
import { markInName } from '../run-method';
import { groupBy } from '../run-staff';
import { runsNotThere, runsOnlyOwnerSees, seenPayslips, seenVersions } from '../seen-pay';
import type { KeptPayslip } from './kept-payslip';
import { PayslipFilesQueue } from './payslip-files.jobs';
import { PayslipFilesService } from './payslip-files.service';
import { noAddress, noRun, notApproved, notReleased, notSent, otherAddress, payslipNotFound, pdfNotReady, simpleRun } from './payslip-refusals';
import { changesOf, releasePayslips } from './payslip-versions';
import type { EmailPayslipDto, EmployeePayslipsDto, PayslipPdfQuery } from './payslips.dto';
import { fileStateOf } from './release-state';

export type PayslipDownload = { name: string; content: Buffer };
type Tx = Prisma.TransactionClient;

const WITH_PERSON = { employee: { select: { employeeCode: true, email: true, payHiddenAt: true } }, file: { select: { id: true } } } satisfies Prisma.PayslipVersionInclude;
type Version = Prisma.PayslipVersionGetPayload<{ include: typeof WITH_PERSON }>;

/** The month and the number of the person. Never the name, because this can stand in the list of downloads of a shared computer. */
const pdfName = (month: string, employeeCode: string) => `payslip-${month}-${employeeCode.replace(/[^A-Za-z0-9_-]+/g, '-')}`;
const nameOf = ({ month, employee }: Pick<Version, 'month' | 'employee'>) => pdfName(monthText(month), employee.employeeCode);

/** Two people can have numbers that look the same in the name of a file. */
function withOtherNames(entries: ZipEntry[]): ZipEntry[] {
  const used = new Map<string, number>();
  return entries.map(({ name, content }) => {
    const times = (used.get(name) ?? 0) + 1;
    used.set(name, times);
    return { name: `${name}${times > 1 ? ` (${times})` : ''}.pdf`, content };
  });
}

/** Payslips of the new payroll for the Owner and HR: giving them out, downloading and sending them. */
@Injectable()
export class PayslipsService {
  private readonly logger = new Logger(PayslipsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: PayslipFilesService,
    private readonly queue: PayslipFilesQueue,
    private readonly mailer: MailService,
  ) {}

  /** For all people of the run whom this person sees, or for some. Those that are given out already stay as they are. */
  async release(user: RequestUser, runId: string, employeeIds?: string[]): Promise<{ released: number }> {
    const companyId = requireCompanyId(user);
    const released = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await lockRun(tx, user, companyId, runId);
      if (run.method !== 'FULL') throw simpleRun();
      if (run.status !== 'APPROVED' && run.status !== 'PAID') throw notApproved();
      const people = await tx.payslip.findMany({ where: { AND: [{ companyId, runId, ...(employeeIds && { employeeId: { in: employeeIds } }) }, seenPayslips(user)] }, select: { employeeId: true } });
      const ids = [...new Set(people.map(({ employeeId }) => employeeId))];
      if (employeeIds?.some((id) => !ids.includes(id))) throw payslipNotFound();
      return releasePayslips(tx, user, run, ids);
    });
    if (released) await this.queue.begin();
    return { released };
  }

  /** Every payslip that a person was given, with its versions. */
  async ofEmployee(user: RequestUser, employeeId: string): Promise<EmployeePayslipsDto> {
    const companyId = requireCompanyId(user);
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { email: true, payHiddenAt: true } });
    if (!employee) throw new NotFoundException('Employee not found');
    assertPayShown(user, employee);
    const versions = await this.prisma.payslipVersion.findMany({
      where: { companyId, employeeId, ...seenVersions(user) }, include: { file: { select: { id: true } } }, orderBy: [{ month: 'desc' }, { releasedAt: 'desc' }, { version: 'desc' }],
    });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(versions.map(({ releasedById }) => releasedById))] } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
    return {
      email: employee.email && hasRealEmail(employee.email) ? employee.email : null,
      payslips: [...groupBy(versions, ({ runId, month }) => `${runId} ${monthText(month)}`).values()].map((ofPayslip) => ({
        month: monthText(ofPayslip[0].month), runId: ofPayslip[0].runId, type: (ofPayslip[0].printed as KeptPayslip).type,
        versions: ofPayslip.map(({ version, payslipId, releasedAt, releasedById, openedAt, takenBackAt, ...row }) => ({
          version, payslipId, releasedAt: releasedAt.toISOString(), releasedBy: names.get(releasedById) ?? 'A former user',
          openedAt: openedAt?.toISOString() ?? null, takenBackAt: takenBackAt?.toISOString() ?? null, file: fileStateOf(row),
        })),
      })),
    };
  }

  async pdf(user: RequestUser, payslipId: string, { version, signatures }: PayslipPdfQuery): Promise<PayslipDownload> {
    const found = await this.find(user, payslipId, version);
    const forPaper = signatures === 'true';
    const content = forPaper ? await this.files.forSignatures(found) : await this.files.read(found);
    await this.record(user, 'PAYSLIP_DOWNLOADED', [found]);
    return { name: `${nameOf(found)}${forPaper ? '-to-sign' : ''}.pdf`, content };
  }

  /** The payslips of a run that count now, as one file. One whose PDF does not come is left out: the page says which, and the others do not wait for it. */
  async all(user: RequestUser, runId: string): Promise<PayslipDownload> {
    assertSignedIn(user);
    const companyId = requireCompanyId(user);
    const versions = await this.prisma.payslipVersion.findMany({ where: { AND: [{ companyId, runId, takenBackAt: null }, seenVersions(user)] }, include: WITH_PERSON, orderBy: [{ month: 'asc' }, { id: 'asc' }] });
    if (!versions.length) throw notReleased();
    const ready = versions.filter(({ file }) => file);
    if (!ready.length || versions.some((version) => fileStateOf(version) === 'MAKING')) throw pdfNotReady();
    const entries: ZipEntry[] = [];
    // One after the other: a file is a call to the store.
    for (const version of ready) entries.push({ name: nameOf(version), content: await this.files.read(version) });
    await this.record(user, 'PAYSLIP_DOWNLOADED', ready);
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId }, select: { id: true, type: true, ownerOnly: true, periodYear: true, periodMonth: true } });
    const month = run ? `${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}` : monthText(versions[0].month);
    // By what is in the file. Nobody but the Owner gets a payslip of somebody whose pay is hidden.
    const mark = run ? markInName(run, ready.some(({ employee }) => employee.payHiddenAt !== null)) : '';
    return { name: `payslips-${month}${mark}.zip`, content: zipOf(withOtherNames(entries)) };
  }

  /** To the address of the record, which the page has shown and somebody has confirmed. The text of the email has no amount. */
  async email(user: RequestUser, payslipId: string, { to }: EmailPayslipDto): Promise<{ ok: true }> {
    const found = await this.find(user, payslipId);
    const address = found.employee.email;
    if (!address || !hasRealEmail(address)) throw noAddress();
    if (address !== to) throw otherAddress();
    const [content, kept] = [await this.files.read(found), found.printed as KeptPayslip];
    const month = monthInWords(found.month);
    const email = renderNoticeEmail({
      kind: 'workspace', subject: `Your payslip for ${month}`, title: `Your payslip for ${month}`, greetingName: kept.employee.name,
      paragraphs: [`${kept.company.name} sends you your payslip for ${month}. It is in the attached file.`, ...(found.ownerOnly ? [] : ['Ask HR when something on it is not right.'])],
      workspaceName: kept.company.name,
    });
    try {
      // Sensitive: no copy for anybody else, and no text in the mail log.
      await this.mailer.sendPlatformMail({
        template: 'payslip', sensitive: true, to: address, ...email, companyId: found.companyId, attachments: [{ filename: `${nameOf(found)}.pdf`, content, contentType: 'application/pdf' }],
      });
    } catch (error) {
      this.logger.warn(`The payslip ${found.id} was not sent by email: ${error instanceof Error ? error.message : String(error)}`);
      throw notSent();
    }
    await this.record(user, 'PAYSLIP_EMAILED', [found]);
    return { ok: true };
  }

  /** The version that counts now, or an earlier one by its number. */
  private async find(user: RequestUser, payslipId: string, version?: number): Promise<Version> {
    assertSignedIn(user);
    const companyId = requireCompanyId(user);
    const found = await this.prisma.payslipVersion.findFirst({ where: { companyId, payslipId, ...(version && { version }) }, include: WITH_PERSON, orderBy: { version: 'desc' } });
    if (!found) {
      const payslip = await this.prisma.payslip.findFirst({ where: { AND: [{ id: payslipId, companyId }, seenPayslips(user)] }, select: { id: true } });
      throw payslip && !version ? notReleased() : payslipNotFound();
    }
    // Before anything else is said about it: nobody but the Owner learns that such a run exists.
    if (found.ownerOnly && user.role !== 'OWNER') throw payslipNotFound();
    assertPayShown(user, found.employee);
    if (!version && found.takenBackAt) throw notReleased();
    return found;
  }

  /** Before a file leaves the server. More people read the general log, so it has only an id, and nothing about a run of the Owner. */
  private async record(user: RequestUser, action: PayslipAction, versions: Pick<PayslipVersion, 'id' | 'companyId' | 'runId' | 'employeeId' | 'month' | 'version' | 'ownerOnly'>[]): Promise<void> {
    const [{ companyId, runId, ownerOnly }] = versions;
    await this.prisma.$transaction((tx) => recordHrChanges(tx, user, { action, runId, people: versions.map(({ employeeId, month, version }) => ({ employeeId, ownerOnly, changes: changesOf(month, version) })) }));
    // Others read the audit log, and for them there is no such run.
    if (ownerOnly || (await runsOnlyOwnerSees(this.prisma, { id: runId })).size) return;
    const what = versions.length === 1 ? { entityType: 'PAYSLIP', entityId: versions[0].id } : { entityType: 'PAYROLL_RUN', entityId: runId };
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, ...what, newValues: { change: action, payslips: versions.length } });
  }
}

/** Whoever sends the run back, pays or releases it at the same moment waits here. A run of the Owner is not there for others. */
async function lockRun(tx: Tx, user: RequestUser, companyId: string, runId: string) {
  await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${runId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  const run = await tx.payrollRun.findFirst({ where: { id: runId, companyId } });
  if (!run || (run.ownerOnly && user.role !== 'OWNER') || (await runsNotThere(tx, user, { id: runId })).size) throw noRun();
  return run;
}
