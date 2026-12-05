import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { TenantContext } from '../tenant/tenant-context';
import { auditRequestMetadata } from '../utils/audit-context';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Security events the product did not otherwise record (Control Center release 8, blueprint I "Security event view").
 * Failed sign-ins of known accounts, MFA resets, platform session ends and support sessions are already recorded
 * elsewhere; the security view reads those where they are.
 */
export type SecurityEventKind =
  | 'platform_admin_denied'
  | 'sign_in_unknown_account'
  | 'account_locked'
  | 'sessions_revoked'
  | 'refresh_token_reuse'
  | 'rate_limited';

export const SECURITY_EVENT_KINDS: readonly SecurityEventKind[] = [
  'platform_admin_denied',
  'sign_in_unknown_account',
  'account_locked',
  'sessions_revoked',
  'refresh_token_reuse',
  'rate_limited',
];

/** How long events are kept (deleted by the scheduled check). */
export const SECURITY_EVENT_RETENTION_DAYS = 90;
/** At most this many events per kind and address per minute on one instance, so a flood cannot fill the table. */
export const SECURITY_EVENT_CAP_PER_MINUTE = 30;

/** A path without its query string (which can carry tokens), cut to the column size. */
export function safePath(path: string | null | undefined): string | null {
  if (!path) return null;
  return path.split('?')[0].split('#')[0].slice(0, 200);
}

/**
 * Writes security events. Never throws and never waits on the caller's path: a failed write is logged (without
 * personal data) and dropped. No email addresses, passwords, tokens or request bodies are ever stored.
 */
@Injectable()
export class SecurityEventsService {
  private readonly logger = new Logger(SecurityEventsService.name);
  private readonly windows = new Map<string, { start: number; count: number }>();
  private droppedCount = 0;

  constructor(private readonly prisma: PrismaService) {}

  /** Events not stored on this instance because of the flood cap, since it started. */
  dropped(): number {
    return this.droppedCount;
  }

  /** True when the event may be stored under the per-minute cap. Exposed for tests. */
  admit(kind: SecurityEventKind, ip: string | null, now = Date.now()): boolean {
    if (this.windows.size > 10_000) this.windows.clear();
    const key = `${kind}:${ip ?? '-'}`;
    const w = this.windows.get(key);
    if (!w || now - w.start >= 60_000) {
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    if (w.count >= SECURITY_EVENT_CAP_PER_MINUTE) {
      this.droppedCount += 1;
      return false;
    }
    w.count += 1;
    return true;
  }

  record(event: { kind: SecurityEventKind; userId?: string | null; companyId?: string | null; path?: string | null; detail?: string | null; ipAddress?: string | null; requestId?: string | null }): Promise<void> {
    const meta = auditRequestMetadata();
    const ipAddress = (event.ipAddress ?? meta.ipAddress ?? null)?.slice(0, 64) ?? null;
    if (!this.admit(event.kind, ipAddress)) return Promise.resolve();
    return TenantContext.runWithSystemAccess(() =>
      this.prisma.platformSecurityEvent.create({
        data: {
          kind: event.kind,
          userId: event.userId ?? null,
          companyId: event.companyId ?? null,
          ipAddress,
          path: safePath(event.path),
          detail: event.detail?.slice(0, 200) ?? null,
          requestId: (event.requestId ?? meta.requestId ?? null)?.slice(0, 100) ?? null,
        },
      }),
    ).then(
      () => undefined,
      (error: Error) => this.logger.warn(`Security event ${event.kind} was not stored: ${error.message}`),
    );
  }

  /** Deletes events past the retention period. Returns how many went. */
  async prune(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - SECURITY_EVENT_RETENTION_DAYS * 86_400_000);
    const r = await TenantContext.runWithSystemAccess(() => this.prisma.platformSecurityEvent.deleteMany({ where: { occurredAt: { lt: before } } }));
    return r.count;
  }
}

/** Global so the platform-admin guard, which every platform module provides itself, can record denials. */
@Global()
@Module({
  providers: [SecurityEventsService],
  exports: [SecurityEventsService],
})
export class SecurityEventsModule {}
