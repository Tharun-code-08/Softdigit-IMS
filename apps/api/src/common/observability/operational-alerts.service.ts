import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import { operationalPoliciesSchema, latencyLowerBound } from './usage-policy';

type AlertInput = { companyId: string; fingerprint: string; category?: string; metric?: string; severity?: string; resource: string; threshold: number; observed: bigint; quotaLimit: bigint; periodStart: Date };
@Injectable()
export class OperationalAlertsService implements OnModuleInit {
  private cursor: string | undefined;
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}
  onModuleInit() { operationalPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_OPERATIONAL_ALERTS', '{}'))); }
  async persist(input: AlertInput) {
    return TenantContext.run({ companyId: input.companyId, inRLSTx: false, systemAccess: false }, async () => this.prisma.$transaction(async (tx) => {
      const id = randomUUID();
      const created = await tx.tenantUsageAlert.createMany({ data: [{ ...input, id }], skipDuplicates: true });
      if (!created.count) {
        await tx.tenantUsageAlert.updateMany({ where: { companyId: input.companyId, fingerprint: input.fingerprint }, data: { observed: input.observed, quotaLimit: input.quotaLimit, threshold: input.threshold, severity: input.severity, category: input.category, metric: input.metric } });
        await tx.tenantUsageAlert.updateMany({ where: { companyId: input.companyId, fingerprint: input.fingerprint, status: 'RESOLVED' }, data: { status: 'OPEN', resolvedAt: null, acknowledgedAt: null, acknowledgedBy: null } });
        return;
      }
      const message = input.category === 'operational' ? `${input.resource}: observed ${input.observed}, threshold ${input.threshold} in the monitored interval.` : `${input.resource}: ${input.threshold}% threshold reached (${input.observed} of ${input.quotaLimit}).`;
      // Fan-out is a single tenant-filtered database statement. No email or push
      // delivery is invented; the existing in-app notification feed reads these rows.
      await tx.$executeRaw(Prisma.sql`INSERT INTO notifications(id,user_id,company_id,title,message,type,priority,module,status,is_read,created_at,reference_type,reference_id,deep_link,action_url)
        SELECT gen_random_uuid(),u.id,${input.companyId}::uuid,'Usage alert',${message},'TENANT_USAGE_ALERT'::"AlertType",${input.severity === 'CRITICAL' || input.threshold === 100 ? 'HIGH' : 'NORMAL'}::"NotificationPriority",'SYSTEM'::"NotificationModule",'UNREAD'::"NotificationStatus",false,now(),'tenant_usage_alert',${id},'/settings/usage','/settings/usage'
        FROM users u JOIN company_memberships m ON m.user_id=u.id AND m.company_id=${input.companyId}::uuid AND m.status='ACTIVE' JOIN roles r ON r.id=m.role_id
        WHERE u.is_active=true AND u.deleted_at IS NULL AND r.name IN ('OWNER','ADMIN')`);
    }));
  }

  async policy(companyId: string) {
    const base = operationalPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_OPERATIONAL_ALERTS', '{}')));
    const override = await this.prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tenant-operational-alerts-v1' } } });
    return { rules: { ...base, ...operationalPoliciesSchema.parse(override ? JSON.parse(override.value) : {}) } };
  }

  async evaluate() {
    const base = operationalPoliciesSchema.parse(JSON.parse(this.config.get<string>('TENANT_OPERATIONAL_ALERTS', '{}')));
    const bucket = new Date(); bucket.setUTCMinutes(0, 0, 0); bucket.setUTCHours(bucket.getUTCHours() - 1);
    await this.prisma.tenantUsageAlert.updateMany({ where: { category: 'operational', fingerprint: { startsWith: 'operational:' }, periodStart: { lt: bucket }, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
    const companies = await this.prisma.tenantUsageAggregate.groupBy({ by: ['companyId'], where: { bucket, ...(this.cursor ? { companyId: { gt: this.cursor } } : {}) }, orderBy: { companyId: 'asc' }, take: 25 });
    if (!companies.length) { this.cursor = undefined; return 0; }
    const ids = companies.map((row) => row.companyId);
    const overrides = await this.prisma.companySetting.findMany({ where: { companyId: { in: ids }, key: 'tenant-operational-alerts-v1' } });
    if (!Object.keys(base).length && !overrides.length) { this.cursor = companies.length === 25 ? ids[24] : undefined; return 0; }
    type Row = { company_id: string; category: string; metric: string; status: number | null; upper: number | null; quantity: bigint };
    const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`SELECT company_id,category,metric,(dimensions->>'status')::int AS status,(dimensions->>'latencyBucket')::int AS upper,SUM(quantity)::bigint AS quantity FROM tenant_usage_aggregates WHERE bucket=${bucket.toISOString()}::timestamptz AND company_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) AND metric IN ('requests','responses','attempts','failed') GROUP BY company_id,category,metric,dimensions->>'status',dimensions->>'latencyBucket' LIMIT 50001`);
    if (rows.length > 50000) throw new Error('Operational alert scan exceeded its bounded dimension budget');
    for (const companyId of ids) {
      const override = overrides.find((row) => row.companyId === companyId);
      const policies = { ...base, ...operationalPoliciesSchema.parse(override ? JSON.parse(override.value) : {}) };
      const own = rows.filter((row) => row.company_id === companyId);
      const sum = (category: string, metric: string) => own.filter((row) => row.category === category && row.metric === metric).reduce((total, row) => total + row.quantity, 0n);
      const responses = sum('api', 'responses');
      const errors = own.filter((row) => row.category === 'api' && row.metric === 'responses' && (row.status ?? 0) >= 400).reduce((total, row) => total + row.quantity, 0n);
      const histogram = new Map<number, bigint>();
      for (const row of own) if (row.category === 'api' && row.metric === 'responses' && row.upper !== null) histogram.set(row.upper, (histogram.get(row.upper) ?? 0n) + row.quantity);
      let p95 = 0; let count = 0n;
      // A bucket upper bound alone cannot prove a latency threshold was crossed.
      // Alert conservatively on the lower bound; dashboard percentiles keep their
      // explicitly labelled upper bounds.
      for (const [upper, quantity] of [...histogram].sort(([a], [b]) => a - b)) { count += quantity; if (count * 100n >= responses * 95n) { p95 = latencyLowerBound(upper); break; } }
      const values = {
        api_requests: { observed: sum('api', 'requests'), samples: sum('api', 'requests') },
        api_errors_percent: { observed: responses ? errors * 100n / responses : 0n, samples: responses },
        api_p95_ms: { observed: BigInt(p95), samples: responses },
        workflow_failures: { observed: sum('workflow', 'failed'), samples: sum('workflow', 'attempts') },
        job_failures: { observed: sum('job', 'failed'), samples: sum('job', 'attempts') },
        integration_failures: { observed: sum('integration', 'failed'), samples: sum('integration', 'attempts') },
      };
      for (const metric of Object.keys(policies) as Array<keyof typeof values>) {
        const policy = policies[metric];
        if (!policy) continue;
        const value = values[metric];
        const fingerprint = `operational:${metric}:${bucket.toISOString()}`;
        if (value.samples >= BigInt(policy.minimumSamples) && value.observed >= BigInt(policy.threshold)) await this.persist({ companyId, fingerprint, resource: metric, metric, category: 'operational', severity: policy.severity, threshold: policy.threshold, observed: value.observed, quotaLimit: BigInt(policy.threshold), periodStart: bucket });
        else await this.prisma.tenantUsageAlert.updateMany({ where: { companyId, fingerprint, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
      }
    }
    this.cursor = companies.length === 25 ? ids[24] : undefined;
    return companies.length;
  }
}
