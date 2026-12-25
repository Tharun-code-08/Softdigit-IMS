import { CanActivate, ExecutionContext, HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../cache/redis.provider';
import { ThrottlerRedisStorage } from '../throttler/throttler-redis.storage';
import { randomUUID } from 'node:crypto';
import { ONE_NAME_IN_USAGE_KEY } from '../decorators/one-name-in-usage.decorator';
import type { RequestUser } from '../types/request-user';
import { TenantContext } from '../tenant/tenant-context';
import { RequestContextStore } from '../context/request-context';
import { TenantUsageService } from './tenant-usage.service';

/** One lightweight durable attempt event; aggregation never runs on the request path. */
@Injectable()
export class TenantUsageGuard implements CanActivate {
  private readonly logger = new Logger(TenantUsageGuard.name);

  constructor(private readonly usage: TenantUsageService, private readonly config: ConfigService, @Inject(REDIS_CLIENT) private readonly redis: Redis) {}
  async canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    // Usage/upgrade controls remain reachable when the API quota is exhausted.
    if (['TenantUsageController', 'OperatorUsageController', 'BillingController'].includes(context.getClass().name)) return true;
    const req = context.switchToHttp().getRequest<{ user?: RequestUser; method: string; tenantUsageRecorded?: boolean; tenantUsageKey?: string; tenantUsageEndpoint?: string; tenantUsageMethod?: string }>();
    if (!req.user?.companyId || req.tenantUsageRecorded) return true;
    const user = req.user;
    return TenantContext.run({ companyId: user.companyId!, inRLSTx: false, systemAccess: false }, async () => {
      const key = randomUUID(); // Never use a client correlation ID as a charging/dedup key.
      req.tenantUsageKey = key;
      const hasOneName = Reflect.getMetadata(ONE_NAME_IN_USAGE_KEY, context.getClass()) === true;
      req.tenantUsageEndpoint = hasOneName ? context.getClass().name : `${context.getClass().name}.${context.getHandler().name}`;
      req.tenantUsageMethod = hasOneName ? undefined : req.method;
      const { plan } = await this.usage.effectivePolicies(user.companyId!);
      const rate = await this.usage.effectiveRate(user.companyId!, plan);
      if (rate) {
        const windowMs = rate.windowSeconds * 1000;
        const result = await new ThrottlerRedisStorage(this.redis).increment(`${user.companyId!}:${rate.windowSeconds}:${rate.limit}`, windowMs, rate.limit, windowMs, 'tenant');
        if (result.isBlocked) {
          context.switchToHttp().getResponse().setHeader('Retry-After', String(result.timeToBlockExpire));
          await this.usage.recordOnce({ companyId: user.companyId!, eventKey: key, category: 'api', metric: 'rate_limited', dimensions: { status: 429 }, actorId: user.id, correlationId: RequestContextStore.getRequestId() });
          await this.usage.auditRateDenial(user, result.timeToBlockExpire);
          throw new HttpException({ code: 'TENANT_RATE_LIMITED', message: 'Organisation request rate exceeded', details: { retryable: true, retry_after: result.timeToBlockExpire } }, 429);
        }
      }
      try {
        const admission = await this.usage.admitRequest(user, key, req.tenantUsageEndpoint, req.tenantUsageMethod as 'GET' | undefined, RequestContextStore.getRequestId());
        if (admission.warning) context.switchToHttp().getResponse().setHeader('X-Tenant-Quota-Warning', 'api_requests');
        req.tenantUsageRecorded = true;
        return true;
      } catch (error) {
        if (error instanceof HttpException) throw error;
        // The caller gets a plain 503; this is the only record of why.
        this.logger.error(`Could not record usage for ${req.tenantUsageEndpoint}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error.stack : undefined);
        throw new ServiceUnavailableException({ code: 'TENANT_METERING_UNAVAILABLE', message: 'Durable usage recording unavailable; request was not executed' });
      }
    });
  }
}
