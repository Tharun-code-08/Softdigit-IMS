import { Injectable, Logger } from '@nestjs/common';
import type { CrmReport } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { resolveRequestUser } from '../../../common/auth/membership-resolver';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { escapeHtml } from '../../../common/mail/escape-html';
import { MailService } from '../../../common/mail/mail.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { DEFAULT_TIME_ZONE } from '../../../common/utils/business-date';
import { hasRealEmail } from '../../../common/auth/no-email';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { CrmSetupService } from '../setup/crm-setup.service';
import { readDefinition } from './report-definition';
import { reportFile } from './report-file';
import { LIMITS } from './report-limits';
import { nextSend, type Schedule, scheduleSchema } from './report-schedule';
import { SavedReportsService } from './saved-reports.service';

/**
 * Emails the reports that are due. Each person gets a file worked out with their own rights as they are at that
 * moment; somebody who has left, lost the report or may not export gets nothing.
 */
@Injectable()
export class ReportSendsService {
  private readonly logger = new Logger(ReportSendsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
    private readonly reports: SavedReportsService,
    private readonly mail: MailService,
  ) {}

  async sweep(now = new Date()): Promise<void> {
    // To find the companies. Each company's reports are then sent as that company.
    const companies = await TenantContext.runWithSystemAccess(() => this.prisma.$queryRaw<{ id: string }[]>`SELECT DISTINCT company_id AS id FROM crm_reports WHERE next_send_at <= ${now}`);
    for (const { id } of companies) await this.company(id, now);
  }

  async company(companyId: string, now = new Date()): Promise<void> {
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      try {
        const { document: setup } = await this.setups.live(companyId);
        const on = setup.features.reportBuilder && setup.features.export && (await this.modules.isEnabled(companyId, null, 'crm'));
        const timeZone = (await companyTimeZone(this.prisma, companyId)) ?? DEFAULT_TIME_ZONE;
        for (const report of await this.prisma.crmReport.findMany({ where: { companyId, nextSendAt: { lte: now } } })) {
          const schedule = scheduleSchema.safeParse(report.schedule);
          // Taken before anything is sent, so a time is sent once, also after a restart or by two servers.
          const taken = await this.prisma.crmReport.updateMany({ where: { id: report.id, nextSendAt: report.nextSendAt }, data: { nextSendAt: schedule.success ? nextSend(schedule.data, now, timeZone) : null } });
          if (taken.count === 0 || !schedule.success) continue;
          const note = on ? await this.send(companyId, report, schedule.data) : 'Not sent: the report builder or exporting is switched off';
          await this.prisma.crmReport.updateMany({ where: { id: report.id }, data: { lastSendNote: note, ...(on ? { lastSentAt: now } : {}) } });
        }
      } catch (error) {
        this.logger.error(`Reports were not sent for ${companyId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  private async send(companyId: string, report: CrmReport, schedule: Schedule): Promise<string> {
    let sent = 0;
    for (const id of schedule.recipients) {
      try {
        if (await this.sendTo(companyId, report, schedule, id)) sent += 1;
      } catch (error) {
        this.logger.warn(`Report ${report.id} did not reach a recipient: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return `Sent to ${sent} of ${schedule.recipients.length}`;
  }

  private async sendTo(companyId: string, report: CrmReport, schedule: Schedule, userId: string): Promise<boolean> {
    const account = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: userId }, include: { role: true } }));
    if (!account || !account.isActive || account.deletedAt || !hasRealEmail(account.email)) return false;
    const user = await resolveRequestUser(this.prisma, account, companyId);
    if (!user || !holdsPermission(user.permissions, 'crm_lead:read') || !holdsPermission(user.permissions, 'crm_lead:export') || !this.reports.mayOpen(user, report)) return false;
    const { asOf, file } = await this.reports.slot(LIMITS.sendWaitMs, async () => {
      const { table, asOf } = await this.reports.work(user, readDefinition(report.definition));
      return { asOf, file: await reportFile(schedule.format, report.name, asOf, table) };
    });
    const line = `"${report.name}" as on ${asOf} is attached. It shows what you may see in the CRM.`;
    await this.mail.sendTenantMail(
      companyId,
      { to: account.email, subject: `Report: ${report.name}`.slice(0, 200), text: line, html: `<p>${escapeHtml(line)}</p>`, attachments: [{ filename: file.filename, content: file.content, contentType: file.contentType }] },
      { template: 'crm_report' },
    );
    return true;
  }
}
