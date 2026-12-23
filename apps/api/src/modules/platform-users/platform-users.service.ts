import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, MembershipStatus, Prisma } from '@prisma/client';
import { describeDevice } from '@/common/mail/security-alert.template';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '@/common/utils/idempotency';
import { buildMeta, prismaCursorArgs } from '@/common/utils/pagination';
import { PrismaService } from '@/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { MfaService } from '../auth/mfa.service';
import { SecurityAlertsService } from '../auth/security-alerts.service';
import { PlatformAuditService, type PlatformAuditAction } from '../platform/platform-audit.service';
import { isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import type { ListUsersQueryDto, ResetMfaDto, UserActionDto } from './platform-users.dto';

const SCOPE = 'platform-users';
export const USER_AUDIT_ACTIONS: PlatformAuditAction[] = ['platform_user_unlock', 'platform_user_mfa_reset', 'platform_user_sessions_end'];
type UserAction = 'unlock' | 'mfa_reset' | 'sessions_end';
type ActionResult = { action: UserAction; userId: string; sessionsEnded?: number };

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * An address shortened to its network, enough to tell "same office" from "another country" without keeping a precise
 * address on screen: 203.0.113.x, or the first three IPv6 groups.
 */
export function ipHint(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return `${v4.split('.').slice(0, 3).join('.')}.x`;
  if (ip.includes(':')) return `${ip.split(':').slice(0, 3).join(':')}:…`;
  return null;
}

/**
 * The cross-tenant user directory and account recovery for platform admins. A person (users row) is one global
 * identity; what they can do in a company comes from their membership there. Never returns password hashes, secrets,
 * backup codes or tokens. Every action takes a reason and a per-dialog requestId, reuses the auth services, ends
 * server-side state, is audited (platform trail plus a copy in each company the person works in) and emails the person.
 */
@Injectable()
export class PlatformUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: PlatformAuditService,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly alerts: SecurityAlertsService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private allowlist() {
    return parsePlatformAdminEmailsFromConfig(this.config);
  }

  list(query: ListUsersQueryDto) {
    return this.sys(async () => {
      const search = query.search?.trim();
      const now = new Date();
      const { take, skip, cursor } = prismaCursorArgs({ take: query.take ?? 25, cursor: query.cursor });
      const where: Prisma.UserWhereInput = {
        ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }] } : {}),
        ...(query.state === 'locked' ? { lockedUntil: { gt: now } } : {}),
        ...(query.state === 'mfa_on' ? { mfaEnabled: true } : {}),
        ...(query.state === 'mfa_off' ? { mfaEnabled: false } : {}),
        ...(query.state === 'inactive' ? { OR: [{ isActive: false }, { deletedAt: { not: null } }] } : {}),
        ...(query.companyId ? { memberships: { some: { companyId: query.companyId } } } : {}),
      };
      if (search && query.state === 'inactive') {
        // Both filters use OR: combine them with AND so neither replaces the other.
        delete where.OR;
        where.AND = [
          { OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }] },
          { OR: [{ isActive: false }, { deletedAt: { not: null } }] },
        ];
      }
      const rows = await this.prisma.user.findMany({
        take,
        skip,
        cursor,
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          deletedAt: true,
          lockedUntil: true,
          mfaEnabled: true,
          lastLoginAt: true,
          createdAt: true,
          memberships: {
            where: { status: MembershipStatus.ACTIVE },
            orderBy: { lastUsedAt: { sort: 'desc', nulls: 'last' } },
            take: 3,
            select: { company: { select: { id: true, companyName: true, companyCode: true } } },
          },
          _count: { select: { memberships: { where: { status: MembershipStatus.ACTIVE } } } },
        },
      });
      const { items, meta } = buildMeta(rows, take - 1);
      const allow = this.allowlist();
      return {
        items: items.map(({ memberships, _count, lockedUntil, ...u }) => ({
          ...u,
          locked: !!lockedUntil && lockedUntil > now,
          lockedUntil: lockedUntil && lockedUntil > now ? lockedUntil : null,
          isPlatformAdmin: isPlatformAdminEmail(u.email, allow),
          companies: memberships.map((m) => m.company),
          companyCount: _count.memberships,
        })),
        meta,
      };
    });
  }

  private async loadIdentity(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phoneVerifiedAt: true,
        isActive: true,
        deletedAt: true,
        createdAt: true,
        lastLoginAt: true,
        passwordChangedAt: true,
        lockedUntil: true,
        failedLoginCount: true,
        mfaEnabled: true,
        mfaMethod: true,
        mfaSecretEncrypted: true,
        mfaEnrolledAt: true,
        onboardingStage: true,
        sessionsRevokedAt: true,
      },
    });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'That user does not exist.' });
    return user;
  }

  /** One person: identity, memberships with the role in each company, two-step status, open sessions, and recent admin actions. */
  detail(userId: string, admin: RequestUser) {
    return this.sys(async () => {
      const now = new Date();
      const user = await this.loadIdentity(userId);
      const [memberships, sessions, backupCodesLeft, trustedDevices, actions] = await Promise.all([
        this.prisma.companyMembership.findMany({
          where: { userId },
          orderBy: [{ status: 'asc' }, { joinedAt: 'asc' }],
          select: {
            status: true,
            joinedAt: true,
            removedAt: true,
            lastUsedAt: true,
            role: { select: { name: true } },
            company: { select: { id: true, companyCode: true, companyName: true, isActive: true, suspendedAt: true } },
          },
        }),
        this.prisma.session.findMany({
          where: { userId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          orderBy: { lastSeenAt: 'desc' },
          take: 50,
          select: { id: true, ip: true, userAgent: true, deviceName: true, client: true, authMethod: true, activeCompanyId: true, createdAt: true, lastSeenAt: true, expiresAt: true },
        }),
        this.prisma.userBackupCode.count({ where: { userId, consumedAt: null } }),
        this.prisma.trustedMfaDevice.count({ where: { userId, revokedAt: null } }),
        this.prisma.platformAuditLog.findMany({
          where: { entityType: 'User', entityId: userId, platformAction: { in: USER_AUDIT_ACTIONS } },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, createdAt: true, platformAction: true, reason: true, outcome: true, user: { select: { name: true } } },
        }),
      ]);
      const companyName = new Map(memberships.map((m) => [m.company.id, m.company.companyName]));
      // Viewing a person's account and sessions is a privileged read: recorded on the platform trail only.
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_user_view', entityType: 'User', entityId: userId, tenantCopy: false });
      // The stored authenticator secret never leaves the API: only whether one is set up does.
      const { lockedUntil, phoneVerifiedAt, sessionsRevokedAt, mfaSecretEncrypted, ...identity } = user;
      return {
        user: {
          ...identity,
          phoneVerified: !!phoneVerifiedAt,
          locked: !!lockedUntil && lockedUntil > now,
          lockedUntil: lockedUntil && lockedUntil > now ? lockedUntil : null,
          sessionsEndedAt: iso(sessionsRevokedAt),
          isPlatformAdmin: isPlatformAdminEmail(user.email, this.allowlist()),
          isSelf: user.id === admin.id,
          // A person can have both ways on: codes to the mobile (the main way) and an authenticator app.
          mfa: { enabled: user.mfaEnabled, method: user.mfaMethod, mobile: user.mfaEnabled && user.mfaMethod === 'SMS', app: user.mfaEnabled && !!mfaSecretEncrypted, enrolledAt: user.mfaEnrolledAt, backupCodesLeft, trustedDevices },
        },
        memberships: memberships.map((m) => ({
          companyId: m.company.id,
          companyCode: m.company.companyCode,
          companyName: m.company.companyName,
          companyState: m.company.suspendedAt ? 'suspended' : m.company.isActive ? 'working' : 'inactive',
          role: m.role.name,
          status: m.status,
          joinedAt: m.joinedAt,
          removedAt: m.removedAt,
          lastUsedAt: m.lastUsedAt,
        })),
        sessions: sessions.map((s) => ({
          id: s.id,
          device: describeDevice(s.userAgent, s.deviceName),
          client: s.client === 'hr-app' ? 'HR app' : s.client === 'mobile-app' ? 'Phone app' : 'Website or desktop',
          signInMethod: s.authMethod,
          ipHint: ipHint(s.ip),
          companyName: s.activeCompanyId ? (companyName.get(s.activeCompanyId) ?? null) : null,
          createdAt: s.createdAt,
          lastSeenAt: s.lastSeenAt,
          expiresAt: s.expiresAt,
        })),
        actions: actions.map(({ user: by, ...a }) => ({ ...a, adminName: by?.name ?? null })),
      };
    });
  }

  unlock(userId: string, admin: RequestUser, dto: UserActionDto) {
    return this.apply(userId, admin, 'unlock', dto, async (user) => {
      if (!(user.lockedUntil && user.lockedUntil > new Date())) throw new ConflictException({ code: 'NOT_LOCKED', message: 'Signing in is not locked for this person.' });
      await this.auth.unlockAccount(userId);
      return { before: { lockedUntil: iso(user.lockedUntil), failedLoginCount: user.failedLoginCount }, after: { lockedUntil: null, failedLoginCount: 0 }, result: {} };
    });
  }

  resetMfa(userId: string, admin: RequestUser, dto: ResetMfaDto) {
    return this.apply(userId, admin, 'mfa_reset', dto, async (user) => {
      if (dto.confirmEmail.trim().toLowerCase() !== user.email.toLowerCase()) {
        throw new BadRequestException({ code: 'CONFIRM_EMAIL_MISMATCH', message: "The address typed does not match this person's email." });
      }
      if (!user.mfaEnabled) throw new ConflictException({ code: 'MFA_NOT_ENABLED', message: 'Two-step sign-in is not on for this person.' });
      await this.mfa.resetBySupport(userId);
      // A lost authenticator can mean a lost phone: end every session so nothing signed in keeps working.
      const { revoked } = await this.auth.endEverySession(userId);
      return {
        before: { mfaEnabled: true, mfaMethod: user.mfaMethod },
        after: { mfaEnabled: false, enrolAtNextSignIn: true },
        result: { sessionsEnded: revoked },
      };
    });
  }

  endSessions(userId: string, admin: RequestUser, dto: UserActionDto) {
    return this.apply(userId, admin, 'sessions_end', dto, async () => {
      const { revoked } = await this.auth.endEverySession(userId);
      return { before: {}, after: { sessionsEnded: revoked }, result: { sessionsEnded: revoked } };
    });
  }

  /**
   * The shared write path. The request id is locked for the whole transaction, so a repeat waits and then replays the
   * stored result. The action runs inside it through the auth services (on their own connections); if it fails nothing
   * is stored and a retry runs it again. The audit trail and the email follow the commit.
   */
  private async apply(
    userId: string,
    admin: RequestUser,
    action: UserAction,
    dto: UserActionDto,
    run: (user: Awaited<ReturnType<PlatformUsersService['loadIdentity']>>) => Promise<{ before: Record<string, unknown>; after: Record<string, unknown>; result: Partial<ActionResult> }>,
  ) {
    const key = `${userId}:${dto.requestId}`;
    const fingerprint = idempotencyFingerprint({ action, userId, ...(dto as object) });
    const outcome = await this.sys(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockIdempotencyKey(tx, key, SCOPE);
          const prior = await getIdempotentResult<{ fingerprint: string; result: ActionResult }>(tx, key, SCOPE);
          if (prior) {
            assertIdempotentPayload(prior, fingerprint);
            return { replayed: true as const, result: prior.result };
          }
          if (userId === admin.id) throw new ConflictException({ code: 'SELF_ACTION', message: 'Use your own account settings for your own account.' });
          const user = await this.loadIdentity(userId);
          if (user.deletedAt) throw new ConflictException({ code: 'USER_DELETED', message: 'This account was deleted.' });
          const change = await run(user);
          const result: ActionResult = { action, userId, ...change.result };
          await setIdempotentResult(tx, key, { fingerprint, result } as unknown as Prisma.InputJsonValue, admin.id, SCOPE);
          return { replayed: false as const, result, change, email: user.email };
        },
        { timeout: 20_000 },
      ),
    );
    if (outcome.replayed) return { ...outcome.result, replayed: true };

    const names: Record<UserAction, PlatformAuditAction> = { unlock: 'platform_user_unlock', mfa_reset: 'platform_user_mfa_reset', sessions_end: 'platform_user_sessions_end' };
    // Each company the person works in sees what SoftDigit did to their account; the reason stays on the platform trail.
    const companies = await this.sys(() => this.prisma.companyMembership.findMany({ where: { userId, status: MembershipStatus.ACTIVE }, select: { companyId: true } }));
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: names[action],
        entityType: 'User',
        entityId: userId,
        recordCode: outcome.email,
        auditAction: AuditAction.UPDATE,
        reason: dto.reason,
        oldValues: outcome.change.before,
        extra: { ...outcome.change.after, requestId: dto.requestId },
        copyCompanyIds: companies.map((c) => c.companyId),
      }),
    );
    const kinds = { unlock: 'account_unlocked', mfa_reset: 'mfa_reset', sessions_end: 'signed_out_by_support' } as const;
    void this.alerts.notify(userId, kinds[action]);
    return { ...outcome.result, replayed: false };
  }
}
