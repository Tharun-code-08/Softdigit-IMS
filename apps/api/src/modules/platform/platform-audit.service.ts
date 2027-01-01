import { Injectable, Logger } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import { auditRequestMetadata } from '../../common/utils/audit-context';
import { redactSensitive } from '../../common/utils/redact';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export type PlatformAuditAction =
  | 'platform_dashboard_view'
  | 'platform_subscription_backfill'
  | 'platform_notification_read'
  | 'platform_notification_read_all'
  | 'platform_health_view'
  | 'platform_config_draft_set'
  | 'platform_config_draft_reset'
  | 'platform_config_publish'
  | 'platform_config_rollback'
  | 'platform_feature_flag_set'
  | 'platform_account_deletion_complete'
  | 'platform_account_deletion_reject'
  | 'platform_custom_field_set'
  | 'platform_config_export'
  | 'platform_config_import'
  | 'platform_workflow_set'
  | 'platform_policy_set'
  | 'platform_ai_allowance_view'
  | 'platform_ai_allowance_default_set'
  | 'platform_ai_allowance_top_up'
  | 'platform_ai_allowance_top_up_revoke'
  | 'platform_admin_sign_in'
  | 'platform_support_take_over'
  | 'platform_support_hand_back'
  | 'platform_support_reply'
  | 'platform_support_note'
  | 'platform_support_update'
  | 'platform_support_assign'
  | 'platform_support_resolve'
  | 'platform_support_reopen'
  | 'platform_support_canned_replies_set'
  | 'platform_support_help_created'
  | 'platform_support_help_updated'
  | 'platform_tenant_view'
  | 'platform_audit_export'
  | 'platform_tenant_suspend'
  | 'platform_tenant_reactivate'
  | 'platform_tenant_plan_change'
  | 'platform_tenant_trial_extend'
  | 'platform_tenant_note'
  | 'platform_invoice_view'
  | 'platform_tenant_usage_set'
  | 'platform_user_view'
  | 'platform_user_unlock'
  | 'platform_user_mfa_reset'
  | 'platform_user_sessions_end'
  | 'platform_support_session_request'
  | 'platform_support_session_end'
  | 'platform_ai_controls_set'
  | 'platform_ai_free_answers_set'
  | 'platform_ai_answer_retired'
  | 'platform_ai_emergency_stop'
  | 'platform_ai_tenant_set'
  | 'platform_ops_check_run'
  | 'platform_job_retry'
  | 'platform_job_failure_view'
  | 'platform_queue_pause'
  | 'platform_queue_resume'
  | 'platform_ops_alert_acknowledge'
  | 'platform_ops_alert_rules_set'
  | 'platform_ops_pager_set'
  | 'platform_ops_pager_test'
  | 'platform_release_add'
  | 'platform_min_versions_set'
  | 'platform_phone_switches_set'
  | 'platform_refund_record'
  | 'platform_credit_note_issue'
  | 'platform_paid_period_change'
  | 'platform_invoice_register_export'
  | 'platform_email_suppression_remove'
  | 'platform_workspace_mail_pause'
  | 'platform_workspace_mail_resume'
  | 'platform_email_preview_send'
  | 'platform_whatsapp_templates_submit'
  | 'platform_whatsapp_sender_set'
  | 'platform_business_template_set'
  /** Opened one email sent from no-reply@ (Communications, No-reply mail). */
  | 'platform_no_reply_mail_view'
  /** Searched the no-reply mail log for one exact address. */
  | 'platform_no_reply_mail_search'
  /** Opened one person's mail history (Communications, People). */
  | 'platform_mail_person_view'
  | 'platform_feature_flag_kill'
  | 'platform_workflow_rollback'
  | 'platform_request_failed'
  | 'platform_security_view'
  | 'platform_incident_create'
  | 'platform_incident_acknowledge'
  | 'platform_incident_edit'
  | 'platform_incident_assign'
  | 'platform_incident_status'
  | 'platform_incident_note'
  | 'platform_incident_link'
  | 'platform_incident_publish'
  | 'platform_incident_review'
  | 'platform_incident_action'
  | 'platform_maintenance_schedule'
  | 'platform_maintenance_cancel'
  | 'platform_coupon_create'
  | 'platform_coupon_update'
  | 'platform_plan_override_set'
  | 'platform_plan_override_clear'
  | 'platform_feature_grant'
  | 'platform_feature_grant_revoke'
  | 'platform_pricing_switchover'
  | 'platform_offline_payment_record'
  | 'platform_sales_lead_update'
  | 'platform_sales_lead_note'
  | 'platform_phone_request_approve'
  | 'platform_phone_request_reject'
  | 'platform_marketing_campaign_create'
  | 'platform_marketing_campaign_update'
  | 'platform_marketing_campaign_test'
  | 'platform_marketing_campaign_start'
  | 'platform_marketing_campaign_pause'
  | 'platform_marketing_campaign_resume'
  | 'platform_marketing_campaign_cancel';

export type PlatformAuditOutcome = 'success' | 'denied' | 'failed';

/**
 * Records what platform admins do. Each action goes to platform_audit_log, the platform-wide trail, and (as before) to
 * the tenant's own audit_logs, so a company still sees what was done to it. Values are redacted before they are kept.
 */
@Injectable()
export class PlatformAuditService {
  private readonly logger = new Logger(PlatformAuditService.name);

  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  async logPlatformAction(args: {
    userId: string;
    adminEmail: string;
    /** Tenant the action was taken on, so it shows in that company's audit trail. */
    companyId?: string | null;
    oldValues?: Record<string, unknown>;
    action: PlatformAuditAction;
    entityType?: string;
    entityId?: string;
    recordCode?: string;
    auditAction?: AuditAction;
    extra?: Record<string, unknown>;
    /** Why the admin did it, for actions that ask. */
    reason?: string | null;
    outcome?: PlatformAuditOutcome;
    /**
     * Also write the tenant's own audit row (default). Off for actions the tenant must not learn of, such as an
     * internal note on their support chat; the platform trail still records the company.
     */
    tenantCopy?: boolean;
    /**
     * Write the tenant copy into each of these companies instead of `companyId` (an action on a person, who can work
     * in several). The platform trail keeps one row.
     */
    copyCompanyIds?: string[];
    /**
     * What the tenant's copy holds in place of `oldValues` and `extra`, for actions where the platform trail keeps
     * more than the workspace may read (an internal note, support triage).
     */
    tenantValues?: { oldValues?: Record<string, unknown>; extra?: Record<string, unknown> };
  }) {
    const meta = auditRequestMetadata();
    await this.writePlatformTrail(args, meta);
    if (args.tenantCopy === false) return;
    for (const companyId of args.copyCompanyIds ?? [args.companyId ?? null]) await this.writeTenantCopy(args, companyId, meta);
  }

  /**
   * A view that a page refreshes on a timer (the Overview reads the dashboard every minute): recorded at most once per
   * `windowMs` per admin, so the trail keeps who looked without a row a minute. Platform trail only.
   */
  async logViewAtMostEvery(args: { userId: string; adminEmail: string; action: PlatformAuditAction; windowMs?: number }, now = new Date()): Promise<boolean> {
    const since = new Date(now.getTime() - (args.windowMs ?? 3_600_000));
    const recent = await TenantContext.runWithSystemAccess(() =>
      this.prisma.platformAuditLog.findFirst({ where: { userId: args.userId, platformAction: args.action, createdAt: { gte: since } }, select: { id: true } }),
    ).catch(() => null);
    if (recent) return false;
    await this.logPlatformAction({ userId: args.userId, adminEmail: args.adminEmail, action: args.action, tenantCopy: false });
    return true;
  }

  private async writeTenantCopy(args: Parameters<PlatformAuditService['logPlatformAction']>[0], companyId: string | null, meta: ReturnType<typeof auditRequestMetadata>) {
    const { oldValues, extra } = args.tenantValues ?? args;
    const write = () => this.audit.log({
      userId: args.userId,
      companyId,
      action: args.auditAction ?? AuditAction.EXPORT_AUDIT,
      entityType: args.entityType ?? 'PlatformAdmin',
      entityId: args.entityId ?? args.userId,
      ...(oldValues ? { oldValues: oldValues as Prisma.InputJsonValue } : {}),
      newValues: {
        platformAction: args.action,
        adminEmail: args.adminEmail,
        recordCode: args.recordCode ?? null,
        ...extra,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    if (!companyId) return write();
    // The admin's request runs in the admin's own company, and row-level security refuses a row for another one,
    // so the copy is written in the scope of the company it belongs to.
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, write);
  }

  /** Never throws: like the tenant audit, a failed write is logged rather than failing an action already done. */
  private async writePlatformTrail(args: Parameters<PlatformAuditService['logPlatformAction']>[0], meta: ReturnType<typeof auditRequestMetadata>) {
    try {
      await TenantContext.runWithSystemAccess(() =>
        this.prisma.platformAuditLog.create({
          data: {
            userId: args.userId,
            adminEmail: args.adminEmail.slice(0, 320),
            action: args.auditAction ?? AuditAction.EXPORT_AUDIT,
            platformAction: args.action,
            companyId: args.companyId ?? null,
            entityType: args.entityType ?? 'PlatformAdmin',
            entityId: (args.entityId ?? args.userId).slice(0, 200),
            recordCode: args.recordCode?.slice(0, 200) ?? null,
            reason: args.reason?.slice(0, 500) ?? null,
            outcome: args.outcome ?? 'success',
            ...(args.oldValues ? { oldValues: redactSensitive(args.oldValues) as Prisma.InputJsonValue } : {}),
            ...(args.extra ? { newValues: redactSensitive(args.extra) as Prisma.InputJsonValue } : {}),
            requestId: meta.requestId?.slice(0, 100) ?? null,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
        }),
      );
    } catch (err) {
      this.logger.error(`Could not write the platform audit trail for ${args.action}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
