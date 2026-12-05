import { CallHandler, ExecutionContext, HttpException, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { AuditAction, Prisma } from '@prisma/client';
import { catchError, throwError, type Observable } from 'rxjs';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { auditRequestMetadata } from '../../common/utils/audit-context';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAdminGuard } from './platform-admin.guard';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

type Req = { method: string; user?: RequestUser; route?: { path?: string }; params?: Record<string, string>; body?: unknown };

/** The outcome a refused or failed change is kept with: denied for 401 and 403, failed for anything else. */
export function outcomeFor(error: unknown): { outcome: 'denied' | 'failed'; status: number; code: string | null } {
  const status = error instanceof HttpException ? error.getStatus() : 500;
  const body = error instanceof HttpException ? error.getResponse() : null;
  const code = body && typeof body === 'object' && 'code' in body && typeof (body as { code: unknown }).code === 'string' ? (body as { code: string }).code.slice(0, 60) : null;
  return { outcome: status === 401 || status === 403 ? 'denied' : 'failed', status, code };
}

/**
 * Every platform change gets an auditable result (blueprint I, release 8). Successful changes are written by their
 * services with their own action names; this records the ones that did not succeed, as `platform_request_failed`
 * with outcome failed or denied, the route pattern, the HTTP status, the error code and the reason the admin gave.
 * The request body is not kept, and neither is the error message (it can quote input). Reads are not recorded.
 * Requests the guard refuses never reach here: those are security events.
 */
@Injectable()
export class PlatformAuditOutcomeInterceptor implements NestInterceptor {
  private readonly logger = new Logger(PlatformAuditOutcomeInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Req>();
    if (READS.has(req.method)) return next.handle();
    const guards = this.reflector.getAllAndMerge<unknown[]>(GUARDS_METADATA, [context.getHandler(), context.getClass()]) ?? [];
    if (!guards.includes(PlatformAdminGuard) || !req.user?.id || !req.user.email) return next.handle();
    return next.handle().pipe(
      catchError((error: unknown) => {
        void this.record(req, error);
        return throwError(() => error);
      }),
    );
  }

  private async record(req: Req, error: unknown) {
    try {
      const { outcome, status, code } = outcomeFor(error);
      const meta = auditRequestMetadata();
      const route = `${req.method} ${req.route?.path ?? ''}`.slice(0, 200);
      const companyId = req.params?.companyId && UUID.test(req.params.companyId) ? req.params.companyId : null;
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : null;
      await TenantContext.runWithSystemAccess(() =>
        this.prisma.platformAuditLog.create({
          data: {
            userId: req.user!.id,
            adminEmail: req.user!.email.slice(0, 320),
            action: AuditAction.UPDATE,
            platformAction: 'platform_request_failed',
            companyId,
            entityType: 'PlatformRoute',
            entityId: route,
            reason,
            outcome,
            newValues: { status, code } as Prisma.InputJsonValue,
            requestId: meta.requestId?.slice(0, 100) ?? null,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
        }),
      );
    } catch (err) {
      this.logger.error(`Could not record a failed platform change: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
