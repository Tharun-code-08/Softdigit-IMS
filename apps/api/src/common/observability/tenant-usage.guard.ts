import { CanActivate, ExecutionContext, HttpException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../cache/redis.provider';
import { ThrottlerRedisStorage } from '../throttler/throttler-redis.storage';
import { randomUUID } from 'node:crypto';
import type { RequestUser } from '../types/request-user';
import { TenantContext } from '../tenant/tenant-context';
import { RequestContextStore } from '../context/request-context';
import { TenantUsageService } from './tenant-usage.service';
import { planRatesSchema } from './usage-policy';

/** One lightweight durable attempt event; aggregation never runs on the request path. */
@Injectable()
export class TenantUsageGuard implements CanActivate {
  constructor(private readonly usage: TenantUsageService, private readonly config: ConfigService, @Inject(REDIS_CLIENT) private readonly redis: Redis) {}
  async canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    // Usage/upgrade controls remain reachable when the API quota is exhausted.
    if (['TenantUsageController', 'OperatorUsageController', 'BillingController'].includes(context.getClass().name)) return true;
    const req = context.switchToHttp().getRequest<{ user?: RequestUser; method: string; tenantUsageRecorded?: boolean; tenantUsageKey?: string; tenantUsageEndpoint?: string }>();
    if (!req.user?.companyId || req.tenantUsageRecorded) return true;
    const user = req.user;
    return TenantContext.run({ companyId: user.companyId!, inRLSTx: false, systemAccess: false }, async () => {
      const key = randomUUID(); // Never use a client correlation ID as a charging/dedup key.
      const { plan } = await this.usage.effectivePolicies(user.companyId!);
      const rates = planRatesSchema.parse(JSON.parse(this.config.get<string>('TENANT_PLAN_RATE_LIMITS', '{}')));
      const limit = rates[plan];
      if (limit !== undefined) {
        if (!Number.isSafeInteger(limit) || limit < 1) throw new ServiceUnavailableException('Invalid tenant rate policy');
        const result = await new ThrottlerRedisStorage(this.redis).increment(user.companyId!, 60000, limit, 60000, 'tenant');
        if (result.isBlocked) {
          context.switchToHttp().getResponse().setHeader('Retry-After', String(result.timeToBlockExpire));
          await this.usage.record({ companyId: user.companyId!, eventKey: key, category: 'api', metric: 'rate_limited', dimensions: { status: 429 }, actorId: user.id });
          await this.usage.auditRateDenial(user, result.timeToBlockExpire);
          throw new HttpException({ code: 'TENANT_RATE_LIMITED', message: 'Organisation request rate exceeded', details: { retryable: true, retry_after: result.timeToBlockExpire } }, 429);
        }
      }
      const reservation = await this.usage.reserve(user, 'api_requests', key, 1);
      if (reservation.warning) context.switchToHttp().getResponse().setHeader('X-Tenant-Quota-Warning', 'api_requests');
      try {
        await this.usage.record({ companyId: user.companyId!, eventKey: key, category: 'api', metric: 'requests', dimensions: { endpoint: `${context.getClass().name}.${context.getHandler().name}`, method: req.method as 'GET' }, actorId: user.id, correlationId: RequestContextStore.getRequestId() ?? null });
        if (reservation.reservationId) await this.usage.settle(user, reservation.reservationId, true);
        req.tenantUsageRecorded = true;
        req.tenantUsageKey = key;
        req.tenantUsageEndpoint = `${context.getClass().name}.${context.getHandler().name}`;
        return true;
      } catch {
        if (reservation.reservationId) await this.usage.settle(user, reservation.reservationId, false);
        throw new ServiceUnavailableException({ code: 'TENANT_METERING_UNAVAILABLE', message: 'Durable usage recording unavailable; request was not executed' });
      }
    });
  }
}
