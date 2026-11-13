import { Injectable, Logger, Optional, type NestMiddleware } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { MetricsService } from './metrics.service';
import { TenantUsageService } from './tenant-usage.service';
import { TenantContext } from '../tenant/tenant-context';
import { RequestContextStore } from '../context/request-context';
import type { RequestUser } from '../types/request-user';

/** Records final HTTP status, including guard failures; never labels raw URLs or IDs. */
@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  private readonly logger = new Logger(MetricsMiddleware.name);
  constructor(private readonly metrics: MetricsService, @Optional() private readonly usage?: TenantUsageService) {}
  use(req: Request, res: Response, next: NextFunction) {
    const start = process.hrtime.bigint();
    const correlationId = RequestContextStore.getRequestId();
    res.once('finish', () => {
      const route = typeof req.route?.path === 'string' ? req.route.path : 'unmatched';
      const status = String(res.statusCode);
      this.metrics.httpRequestDuration.labels(route, req.method, status).observe(Number(process.hrtime.bigint() - start) / 1e9);
      if (res.statusCode >= 500) this.metrics.httpErrors.labels(route, req.method, status).inc();
      const request = req as Request & { user?: RequestUser; tenantUsageKey?: string; tenantUsageEndpoint?: string };
      if (this.usage && request.user?.companyId && request.tenantUsageKey) {
        const durationMs = Math.min(2147483647, Math.max(0, Math.round(Number(process.hrtime.bigint() - start) / 1e6)));
        const latencyBucket = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000, 2147483647].find((upper) => durationMs <= upper)!;
        // Admission is already durable. Record the observed outcome off the response
        // path; failures are visible and the summary reports unmatched admissions.
        void TenantContext.run({ companyId: request.user.companyId, inRLSTx: false, systemAccess: false }, async () => {
          await this.usage!.record({ companyId: request.user!.companyId!, eventKey: `${request.tenantUsageKey}:response`, category: 'api', metric: 'responses', durationMs,
            dimensions: { endpoint: request.tenantUsageEndpoint, method: req.method as 'GET', status: res.statusCode, latencyBucket }, actorId: request.user!.id, correlationId });
        }).catch(() => this.logger.error('Durable HTTP outcome write failed; admitted request remains recorded with unknown outcome'));
      }
    });
    next();
  }
}
