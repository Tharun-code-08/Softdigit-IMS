import { SecurityEventsService, type SecurityEventKind } from '../../common/security/security-events.service';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecurityAlertsService, type SecurityAlertExtra, type SecurityAlertKind } from './security-alerts.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { AuditAction, MembershipStatus, OnboardingStage, RoleName, StaffPhoneState, type Prisma, type Session } from '@prisma/client';
import { lastUsedCompanyId, markLastUsed, memberOf, roleInCompany } from '../../common/auth/company-members';
import { assertCompanyOpen, lastUsableCompanyId } from '../../common/auth/company-suspension';
import { assertAppCanGoOn, mfaRecommendedFor, mfaRequiredFor, securityStageUpdateFor, storedSignInMethod, type SignInMethod } from '../../common/auth/onboarding-stage';
import {
  appSessionExpiry,
  appSessionLimits,
  DEFAULT_MOBILE_REFRESH_EXPIRES,
  DEFAULT_MOBILE_SESSION_MAX_AGE,
  HR_APP_CLIENT,
  isPhoneApp,
  MOBILE_APP_CLIENT,
  secondsUntil,
  type ClientCapability,
  type SessionClient,
} from '../../common/auth/app-session';
import { ACCESS_ENDED_NO_HR, signInEnded, type SignInEnd } from '../../common/auth/hr-app-refusals';
import type { SecondStep } from '../../common/auth/second-step';
import { DEFAULT_REFRESH_EXPIRES, webSessionTtlMs } from '../../common/auth/session-cookie';
import {
  idleTimeoutHoursFor,
  IDLE_TIMEOUT_KEY,
  MAX_SESSIONS_KEY,
  inactiveMs,
  sessionPolicyFrom,
  type SessionPolicy,
} from '../../common/auth/session-policy';
import { TenantContext } from '../../common/tenant/tenant-context';
import { realEmail } from '../../common/auth/no-email';
import { PrismaService } from '../../prisma/prisma.service';
import { StaffJoinService } from './staff-join.service';
import { withHrMarks } from '../../common/auth/hr-marks';
import { resolveRolePermissions } from '../../common/auth/role-permissions';
import { AvatarStorageService } from '../../common/upload/avatar-storage.service';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { maskPhone } from '../../common/otp/phone';
import { AttemptSource } from '../../common/enums/attempt-source.enum';
import { AuditReason } from '../../common/enums/audit-reason.enum';
import { LoginDto } from './dto/login.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';
import { isShopScopedRole } from '../../common/utils/shop-scope';
import {
  isPlatformAdminEmail,
  parsePlatformAdminEmailsFromConfig,
} from '../platform/platform-admin.util';

type RefreshPayload = { sub: string; sid: string; refreshId: string };
/** Phone apps: how long a replaced renewal token still works while nobody used the one that replaced it. */
const LOST_ANSWER_MS = 72 * 3600_000;
/** Phone apps: how often a renewal starts again because another one of the same sign-in was faster. */
const RENEWAL_TRIES = 5;
/** `cid` = the session's active company: the request resolves role and shop from that membership. */
/** `dev`: the phone app's device id, only on tokens of phone-app sessions (step-up, mobile A10). `sid`: the sign-in it belongs to. */
type AccessPayload = { sub: string; email: string; role: string; sid: string; pwd?: string; cid?: string; dev?: string };
type SessionUserRecord = {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  passwordChangedAt?: Date | null;
  onboardingStage?: OnboardingStage;
  /** The account's own role: used only when the person has no workspace (yet). */
  role: {
    name: string;
    permissions: unknown;
  };
};

type LoginUserRecord = SessionUserRecord & {
  passwordHash: string;
  isActive: boolean;
  failedLoginCount: number;
  lockedUntil: Date | null;
  mfaEnabled: boolean;
};

export type LoginContext = {
  ip?: string | null;
  userAgent?: string | null;
  deviceId?: string | null;
  requestId?: string;
  /** How long the browser says its user has been idle (B1.2 idle timeout). */
  idleMs?: number;
  /** How the user signed in; Google sessions skip forced authenticator enrollment. */
  method?: SignInMethod;
  /** 'mobile-app' or 'hr-app' when a phone app signs in or refreshes (common/auth/app-session.ts). */
  client?: SessionClient | null;
  /** Shown in the device list. */
  deviceName?: string | null;
  /** What the native client can handle (e.g. the set-up screens). */
  capabilities?: ClientCapability[];
  /** The phone app cannot lock itself: the workspace idle timeout applies to its session. */
  appLockOff?: boolean;
  /** A password was typed or chosen for this sign-in: when that password was set. Never for Google, a number or HR's code. */
  passwordSetAt?: Date | null;
  /** The two-step check was passed for this sign-in, and with what. */
  secondStep?: SecondStep;
  /** The sign-in the request belongs to. */
  sessionId?: string;
  /**
   * This sign-in comes back by itself on a new phone: the one it is carried over from, and when that one began
   * (RestoreKeyService). Nobody typed anything, so it says nothing of a password or a second step.
   */
  restoredFrom?: { id: string; createdAt: Date };
};


/** Security emails that are also kept as security events (release 8). */
const SECURITY_EVENT_FOR_ALERT: Partial<Record<SecurityAlertKind, SecurityEventKind>> = {
  account_locked: 'account_locked',
  sessions_revoked: 'sessions_revoked',
  token_reuse: 'refresh_token_reuse',
};

/** A sign-in as the lists show it: `restored` when it came back by itself on a new phone. */
const sessionShown = <T extends { restoredFromId: string | null }>({ restoredFromId, ...session }: T) => ({ ...session, restored: Boolean(restoredFromId) });

/** The request comes from the phone app this sign-in belongs to, on its own phone. */
const isOnItsPhone = (session: Session, ctx: LoginContext) =>
  isPhoneApp(session.client) && session.client === ctx.client && Boolean(ctx.deviceId) && ctx.deviceId === session.deviceId;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly avatarStorage: AvatarStorageService,
    private readonly audit: AuditService,
    @Optional() private readonly securityAlerts?: SecurityAlertsService,
    @Optional() private readonly platformAudit?: PlatformAuditService,
    @Optional() private readonly securityEvents?: SecurityEventsService,
    @Optional() private readonly staffJoin?: StaffJoinService,
  ) {}

  /** Security email about a change to this account; never awaited, never fails the request. */
  private alert(userId: string, kind: SecurityAlertKind, ctx: LoginContext = {}, extra: SecurityAlertExtra = {}) {
    void this.securityAlerts?.notify(
      userId,
      kind,
      { ip: ctx.ip, userAgent: ctx.userAgent, deviceName: ctx.deviceName, deviceKey: ctx.deviceId ?? ctx.userAgent ?? null },
      extra,
    );
    const event = SECURITY_EVENT_FOR_ALERT[kind];
    if (event) void this.securityEvents?.record({ kind: event, userId, ipAddress: ctx.ip ?? null, requestId: ctx.requestId ?? null, detail: kind === 'sessions_revoked' ? 'self' : null });
  }

  /**
   * Whether this sign-in comes from a device the person used in the last 90 days: the same phone
   * (device id), or the same browser (user agent). The very first sign-in of an account is not
   * "new" either: there is nothing to compare it with, and a welcome email covers it.
   */
  private async isFamiliarDevice(userId: string, ctx: LoginContext): Promise<boolean> {
    const since = new Date(Date.now() - 90 * 24 * 3600_000);
    const any = await this.prisma.session.findFirst({ where: { userId }, select: { id: true } });
    if (!any) return true;
    const where = ctx.deviceId
      ? { userId, deviceId: ctx.deviceId, createdAt: { gte: since } }
      : ctx.userAgent
        ? { userId, userAgent: ctx.userAgent.slice(0, 512), createdAt: { gte: since } }
        : null;
    if (!where) return true;
    return !!(await this.prisma.session.findFirst({ where, select: { id: true } }));
  }

  private bcryptRounds() {
    const value = Number(this.config.get<string | number>('BCRYPT_ROUNDS') ?? 12);
    return Number.isFinite(value) && value >= 10 && value <= 14 ? value : 12;
  }

  private lockoutThreshold() {
    return Number(this.config.get<string | number>('LOCKOUT_THRESHOLD') ?? 5);
  }

  private lockoutDurationMs() {
    return Number(this.config.get<string | number>('LOCKOUT_DURATION_MIN') ?? 15) * 60 * 1000;
  }

  /**
   * Progressive lockout windows reduce brute-force throughput across repeated
   * lock cycles. The first lock uses base duration; subsequent lock cycles
   * double up to an upper bound.
   */
  private lockoutUntilForFailures(nextFailedCount: number): Date {
    const threshold = this.lockoutThreshold();
    const severity = Math.max(1, nextFailedCount - threshold + 1);
    const multiplier = Math.min(8, 2 ** (severity - 1));
    return new Date(Date.now() + this.lockoutDurationMs() * multiplier);
  }

  /**
   * The signed-in person as the app sees them in one company (the session's active one):
   * role, home shop and permissions from their membership there, plus every workspace
   * they can switch to. Memberships span companies, so they are read with system access.
   */
  private async toSessionUser(user: SessionUserRecord, companyId: string | null) {
    let role: { name: string; permissions: unknown } = user.role;
    let shop: { id: string; shopNumber: string; shopName: string; isActive: boolean; companyId: string | null } | null = null;
    let shopId: string | null = null;
    const { membership, workspaces } = await TenantContext.runWithSystemAccess(async () => ({
      membership: companyId
        ? await this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: user.id, companyId } }, include: { role: true, defaultShop: true } })
        : null,
      workspaces: await this.workspacesOf(user.id, companyId),
    }));
    if (membership) {
      role = membership.role;
      shop = membership.defaultShop;
      shopId = membership.defaultShopId;
    }
    const permissions = withHrMarks(await resolveRolePermissions(this.prisma, companyId, role), membership);
    const allowlist = parsePlatformAdminEmailsFromConfig(this.config);
    const shops = companyId ? await TenantContext.runWithSystemAccess(() => this.accessibleShops(user.id, companyId, role.name, shopId)) : [];
    return {
      id: user.id,
      name: user.name,
      email: realEmail(user.email),
      role: role.name,
      shopId,
      // B6.1b: the home shop, and the shops a header switcher may pick a working shop from (X-Shop-Id).
      homeShopId: shopId,
      shops,
      companyId,
      permissions,
      ...(membership?.isHr ? { isHr: true } : {}),
      isPlatformAdmin: isPlatformAdminEmail(user.email, allowlist),
      avatarUrl: user.avatarUrl,
      onboardingStage: user.onboardingStage ?? OnboardingStage.DONE,
      shop: shop
        ? {
            id: shop.id,
            shopNumber: shop.shopNumber,
            shopName: shop.shopName,
            isActive: shop.isActive,
            companyId: shop.companyId,
          }
        : null,
      workspaces,
    };
  }

  /**
   * The active shops a person may act in, in shop-number order (B6.1b): every shop of the company for a
   * company-wide role; the home shop and the granted ones (user_shop_access) for a shop-scoped role.
   */
  private async accessibleShops(userId: string, companyId: string, roleName: string, homeShopId: string | null) {
    const select = { id: true, shopNumber: true, shopName: true } as const;
    if (!isShopScopedRole(roleName as RoleName)) {
      return this.prisma.shop.findMany({ where: { companyId, isActive: true }, select, orderBy: { shopNumber: 'asc' } });
    }
    const granted = (await this.prisma.userShopAccess.findMany({ where: { userId, companyId }, select: { shopId: true } })).map((row) => row.shopId);
    const ids = [...new Set([...(homeShopId ? [homeShopId] : []), ...granted])];
    return this.prisma.shop.findMany({ where: { companyId, isActive: true, id: { in: ids } }, select, orderBy: { shopNumber: 'asc' } });
  }

  /** The companies a person may work in (ACTIVE memberships), oldest first, the active one marked. */
  private async workspacesOf(userId: string, activeCompanyId: string | null) {
    const rows = await this.prisma.companyMembership.findMany({
      where: { userId, status: MembershipStatus.ACTIVE },
      include: { company: { select: { companyName: true } }, role: { select: { name: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((row) => ({ companyId: row.companyId, companyName: row.company.companyName, role: row.role.name, active: row.companyId === activeCompanyId }));
  }

  /**
   * The company a sign-in opens: the person's most recently used ACTIVE membership (the
   * earliest joined when none was used yet), marked as used now. Null when they belong to none.
   */
  private async chooseSignInCompany(userId: string): Promise<string | null> {
    return TenantContext.runWithSystemAccess(async () => {
      // Suspended workspaces are skipped; if every one is suspended, WORKSPACE_SUSPENDED (release 4).
      const companyId = await lastUsableCompanyId(this.prisma, userId);
      if (companyId) await markLastUsed(this.prisma, userId, companyId);
      return companyId;
    });
  }

  /** The person's last-used company, read with system access (memberships span companies). */
  private lastUsedCompany(userId: string): Promise<string | null> {
    return TenantContext.runWithSystemAccess(() => lastUsedCompanyId(this.prisma, userId));
  }

  /** This company, when the person works in it and it is open; null otherwise. */
  private openCompanyOf(userId: string, companyId: string): Promise<string | null> {
    return TenantContext.runWithSystemAccess(async () => {
      await assertCompanyOpen(this.prisma, companyId);
      const membership = await this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } }, select: { status: true } });
      return membership?.status === MembershipStatus.ACTIVE ? companyId : null;
    });
  }

  /**
   * The role that decides the security policy: the one held in the company being opened,
   * or the account's own role when there is none.
   */
  private async roleForPolicy(user: { id: string; role: { name: RoleName } }, companyId: string | null): Promise<{ name: RoleName }> {
    if (!companyId) return user.role;
    const membership = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: user.id, companyId } }, include: { role: { select: { name: true } } } }),
    );
    return membership?.role ?? user.role;
  }

  /**
   * Switches the session behind `refreshToken` to another company the person belongs to,
   * then rotates its tokens: the new access token carries the new active company. The
   * last-used workspace follows, so the next sign-in opens it too. Audited in both.
   */
  async switchWorkspace(refreshToken: string | undefined, actor: { id: string; companyId: string | null }, companyId: string, ctx: LoginContext = {}) {
    if (!refreshToken) throw new UnauthorizedException('Missing refresh token');
    let payload: RefreshPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshPayload>(refreshToken, { secret: this.config.getOrThrow<string>('REFRESH_SECRET') });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.sub !== actor.id) throw new UnauthorizedException('Invalid refresh token');
    await TenantContext.runWithSystemAccess(async () => {
      const membership = await this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: actor.id, companyId } } });
      if (!membership || membership.status !== MembershipStatus.ACTIVE) throw new ForbiddenException('You are not a member of that workspace.');
      await assertCompanyOpen(this.prisma, companyId);
      if (ctx.capabilities) await this.assertAppCanOpen(payload.sid, actor.id, companyId, ctx.capabilities);
      // A session opened with a code HR showed stays in the company that showed it.
      const updated = await this.prisma.session.updateMany({ where: { id: payload.sid, userId: actor.id, revokedAt: null, authMethod: { not: 'hr_code' } }, data: { activeCompanyId: companyId } });
      if (updated.count !== 1) throw new UnauthorizedException('Invalid refresh token');
      await markLastUsed(this.prisma, actor.id, companyId);
      for (const [side, id] of [['left', actor.companyId], ['joined', companyId]] as const) {
        if (!id) continue;
        await this.audit.log({ companyId: id, userId: actor.id, action: AuditAction.UPDATE, entityType: 'WORKSPACE_SWITCH', entityId: actor.id, newValues: { side, from: actor.companyId, to: companyId }, ipAddress: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, requestId: ctx.requestId });
      }
    });
    // The rotation reads the person's row in the NEW company: done with system access.
    return TenantContext.runWithSystemAccess(() => this.refreshFromToken(refreshToken, ctx));
  }

  /** Before anything is written: an app without the set-up screens stays in the company where it is when the role in the other one still needs two-step. */
  private async assertAppCanOpen(sessionId: string, userId: string, companyId: string, capabilities: ClientCapability[]): Promise<void> {
    const [session, user] = await Promise.all([
      this.prisma.session.findUnique({ where: { id: sessionId }, select: { authMethod: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, include: { role: true } }),
    ]);
    if (!session || !user) throw new UnauthorizedException('Invalid refresh token');
    const update = securityStageUpdateFor({ ...user, role: await this.roleForPolicy(user, companyId) }, storedSignInMethod(session.authMethod));
    assertAppCanGoOn(update?.onboardingStage ?? user.onboardingStage, capabilities);
  }

  /** Browser/desktop session lifetime after the last refresh (JWT_REFRESH_EXPIRES, default 400 days). */
  private refreshTtlMs(): number {
    return webSessionTtlMs(this.config.get<string>('JWT_REFRESH_EXPIRES', DEFAULT_REFRESH_EXPIRES));
  }

  /** The refresh token's own expiry, in whole seconds (matches the session row). */
  private refreshTtl(): number {
    return Math.floor(this.refreshTtlMs() / 1000);
  }

  private passwordVersion(passwordChangedAt?: Date | null): string | undefined {
    return passwordChangedAt ? passwordChangedAt.toISOString() : undefined;
  }

  private async signAccessToken(args: {
    userId: string;
    sessionId: string;
    email: string;
    roleName: string;
    passwordChangedAt?: Date | null;
    companyId?: string | null;
    /** Phone-app sessions only (step-up, mobile A10). */
    deviceId?: string | null;
  }) {
    const payload: AccessPayload = {
      sub: args.userId,
      email: args.email,
      role: args.roleName,
      sid: args.sessionId,
    };
    if (args.companyId) payload.cid = args.companyId;
    if (args.deviceId) payload.dev = args.deviceId;
    const pwd = this.passwordVersion(args.passwordChangedAt);
    if (pwd) payload.pwd = pwd;
    return this.jwt.signAsync(payload);
  }

  /**
   * Mint a new session row + signed refresh token. The refreshId is the
   * unguessable secret stored as a bcrypt hash on the row; the row id is
   * embedded in the JWT so we can find the matching session in O(1) and
   * compare-and-swap on it during rotation.
   */
  private async issueSession(id: string, userId: string, ctx: LoginContext, activeCompanyId: string | null = null, roleName: string | null = null) {
    const refreshId = randomUUID();
    const refreshHash = await bcrypt.hash(refreshId, this.bcryptRounds());
    const now = new Date();
    // The new phone app (always with a device id): sliding lifetime, one session per device.
    const app = isPhoneApp(ctx.client) && ctx.deviceId ? { client: ctx.client, deviceId: ctx.deviceId } : null;
    // A sign-in that came back is as old as the one it was carried over from, and ends when that one would.
    const createdAt = ctx.restoredFrom?.createdAt ?? now;
    const expiresAt = app ? this.phoneSessionEnd(app.client, activeCompanyId ? roleName : null, createdAt, now) : new Date(now.getTime() + this.refreshTtlMs());
    if (app) {
      // Signing in again on the same phone ends that phone's previous session in the same app.
      await this.prisma.session.updateMany({
        where: { userId, client: app.client, deviceId: app.deviceId, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    const session = await this.prisma.session.create({
      data: {
        id,
        userId,
        refreshHash,
        ip: ctx.ip ?? null,
        userAgent: ctx.userAgent?.slice(0, 512) ?? null,
        deviceName: ctx.deviceName ?? null,
        createdAt,
        lastSeenAt: now,
        expiresAt,
        authMethod: ctx.method ?? 'password',
        activeCompanyId,
        client: app?.client ?? null,
        deviceId: app?.deviceId ?? null,
        ...(ctx.passwordSetAt ? { passwordSetAt: ctx.passwordSetAt } : {}),
        ...(ctx.secondStep ? { secondStep: ctx.secondStep } : {}),
        ...(ctx.restoredFrom ? { restoredFromId: ctx.restoredFrom.id } : {}),
      },
    });
    await this.enforceSessionLimit(userId, session.id, activeCompanyId);
    const refreshToken = await this.jwt.signAsync(
      { sub: userId, sid: session.id, refreshId } satisfies RefreshPayload,
      {
        secret: this.config.getOrThrow<string>('REFRESH_SECRET'),
        expiresIn: app ? secondsUntil(expiresAt, now) : this.refreshTtl(),
      },
    );
    return { sessionId: session.id, refreshToken };
  }

  /** Phone-app session lifetime: MOBILE_REFRESH_EXPIRES (60d) sliding, MOBILE_SESSION_MAX_AGE (180d) cap. */
  private appSessionLimits() {
    return appSessionLimits({
      refresh: this.config.get<string>('MOBILE_REFRESH_EXPIRES', DEFAULT_MOBILE_REFRESH_EXPIRES),
      maxAge: this.config.get<string>('MOBILE_SESSION_MAX_AGE', DEFAULT_MOBILE_SESSION_MAX_AGE),
    });
  }

  /** When a phone-app session ends if it is renewed (or created) at `now`; `roleName` is the one in its active company. */
  private phoneSessionEnd(client: SessionClient, roleName: string | null, createdAt: Date, now: Date): Date {
    // A staff login in the HR app has no longest age: only a long time without use ends it.
    if (client === HR_APP_CLIENT && roleName === RoleName.STAFF) return new Date(now.getTime() + this.refreshTtlMs());
    return appSessionExpiry(createdAt, now, this.appSessionLimits());
  }

  private dummyPasswordHash?: Promise<string>;

  /** Compares against a throwaway hash (made once, at the configured cost) and ignores the result. */
  private async equalizeLoginTiming(password: string | undefined): Promise<void> {
    this.dummyPasswordHash ??= bcrypt.hash('timing-equalizer-not-a-password', this.bcryptRounds());
    try {
      await bcrypt.compare(String(password ?? ''), await this.dummyPasswordHash);
    } catch {
      // Timing only: a failure here must never change the answer.
    }
  }

  async validateCredentials(
    dto: LoginDto,
    ctx: LoginContext = {},
  ): Promise<LoginUserRecord> {
    const email = dto.email.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { role: true },
    });
    // Generic message — don't leak whether the email exists or whether the
    // account is locked. Ops can still see lock state in logs/admin.
    const generic = 'Invalid credentials or account temporarily locked';
    if (!user || !user.isActive) {
      // Cannot audit user not found (no userId or companyId available)
      this.logger.log(
        JSON.stringify({
          requestId: ctx.requestId,
          event: 'LOGIN_FAILED',
          reason: 'USER_NOT_FOUND',
        }),
      );
      // Spend the same time as a real password check, so the response time does not reveal whether the address has an account.
      await this.equalizeLoginTiming(dto.password);
      // No address is kept: an unknown address is often a typo of someone's real one.
      void this.securityEvents?.record({ kind: 'sign_in_unknown_account', ipAddress: ctx.ip ?? null, requestId: ctx.requestId ?? null, detail: user ? 'inactive_account' : null, userId: user?.id ?? null });
      throw new UnauthorizedException(generic);
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      // Log failed login with user identified but account locked
      const companyId = await this.lastUsedCompany(user.id);
      if (companyId) {
        await this.audit.log({
          companyId,
          userId: user.id,
          action: AuditAction.LOGIN_FAILED,
          reason: AuditReason.ACCOUNT_LOCKED,
          ipAddress: ctx.ip ?? null,
          userAgent: ctx.userAgent ?? null,
          metadata: {
            email,
            attemptSource: AttemptSource.MOBILE,
          },
          requestId: ctx.requestId,
        });
      }
      this.logger.log(
        JSON.stringify({
          requestId: ctx.requestId,
          event: 'LOGIN_FAILED',
          reason: 'ACCOUNT_LOCKED',
          userId: user.id,
        }),
      );
      throw new UnauthorizedException(generic);
    }

    let passwordOk = false;
    try {
      passwordOk = await bcrypt.compare(dto.password, user.passwordHash);
    } catch (err) {
      this.logger.warn(
        `bcrypt.compare failed for userId=${user.id}: ${(err as Error)?.message ?? 'unknown'}`,
      );
      passwordOk = false;
    }
    if (!passwordOk) {
      // Use the persisted post-increment counter inside one transaction so
      // lockout escalation reflects true concurrent failure volume.
      const threshold = this.lockoutThreshold();
      const lockedUntil = await this.prisma.$transaction(async (tx) => {
        const afterIncrement = await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
          select: { failedLoginCount: true },
        });
        if (afterIncrement.failedLoginCount >= threshold) {
          const until = this.lockoutUntilForFailures(afterIncrement.failedLoginCount);
          await tx.user.update({
            where: { id: user.id },
            data: { lockedUntil: until },
          });
          return until;
        }
        return null;
      });
      if (lockedUntil) this.alert(user.id, 'account_locked', ctx, { lockedUntil });
      // Log failed login with user identified but invalid password
      const companyId = await this.lastUsedCompany(user.id);
      if (companyId) {
        await this.audit.log({
          companyId,
          userId: user.id,
          action: AuditAction.LOGIN_FAILED,
          reason: AuditReason.INVALID_PASSWORD,
          ipAddress: ctx.ip ?? null,
          userAgent: ctx.userAgent ?? null,
          metadata: {
            email,
            attemptSource: AttemptSource.MOBILE,
          },
          requestId: ctx.requestId,
        });
      }
      this.logger.log(
        JSON.stringify({
          requestId: ctx.requestId,
          event: 'LOGIN_FAILED',
          reason: 'INVALID_PASSWORD',
          userId: user.id,
        }),
      );
      throw new UnauthorizedException(generic);
    }

    // A company code (the apps send one) chooses which workspace this sign-in opens. It
    // must be one the person is an active member of; anything else gets the same generic
    // refusal as a wrong password, so the code cannot be used to probe memberships.
    if (dto.companyCode) {
      const membership = await TenantContext.runWithSystemAccess(async () => {
        const company = await this.prisma.company.findFirst({ where: { companyCode: { equals: dto.companyCode, mode: 'insensitive' } }, select: { id: true } });
        if (!company) return null;
        return this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: user.id, companyId: company.id } } });
      });
      if (!membership || membership.status !== MembershipStatus.ACTIVE) {
        this.logger.log(JSON.stringify({ requestId: ctx.requestId, event: 'LOGIN_FAILED', reason: 'NOT_A_MEMBER_OF_COMPANY_CODE', userId: user.id }));
        throw new UnauthorizedException(generic);
      }
      // A suspended workspace is refused by name rather than silently opening another one.
      await assertCompanyOpen(this.prisma, membership.companyId);
      // It becomes the last-used workspace, so the session that follows (now, or after
      // the MFA step) opens it.
      await TenantContext.runWithSystemAccess(() => markLastUsed(this.prisma, user.id, membership.companyId));
    }

    // Reset lockout state on success.
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }

    return user as LoginUserRecord;
  }

  async lockAccountForMfa(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { failedLoginCount: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is not active');
    }
    const nextFailedCount = Math.max(user.failedLoginCount, this.lockoutThreshold());
    const lockedUntil = this.lockoutUntilForFailures(nextFailedCount);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedLoginCount: nextFailedCount,
        lockedUntil,
      },
    });
    this.alert(userId, 'account_locked', {}, { lockedUntil });
    return lockedUntil;
  }

  async login(dto: LoginDto, ctx: LoginContext = {}) {
    const user = await this.validateCredentials(dto, ctx);
    return this.issueSessionForUser(user.id, ctx);
  }

  async refreshFromToken(refreshToken: string | undefined, ctx: LoginContext = {}) {
    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }
    const { payload, expired } = await this.readRefreshToken(refreshToken, ctx);
    for (let tries = 0; tries < RENEWAL_TRIES; tries += 1) {
      const renewed = await this.renewSession(payload, expired, ctx);
      if (renewed) return renewed;
    }
    throw new ConflictException('This sign-in is being renewed already. Try again.');
  }

  /** A phone app token whose time is over is still read: to say that the sign-in has ended, or because its answer was lost. */
  private async readRefreshToken(refreshToken: string, ctx: LoginContext): Promise<{ payload: RefreshPayload; expired: boolean }> {
    const secret = this.config.getOrThrow<string>('REFRESH_SECRET');
    try {
      return { payload: await this.jwt.verifyAsync<RefreshPayload>(refreshToken, { secret }), expired: false };
    } catch (error) {
      const expired = isPhoneApp(ctx.client) && (error as Error)?.name === 'TokenExpiredError';
      const payload = expired ? await this.jwt.verifyAsync<RefreshPayload>(refreshToken, { secret, ignoreExpiration: true }).catch(() => null) : null;
      if (!payload) throw new UnauthorizedException('Invalid refresh token');
      return { payload, expired };
    }
  }

  /** Null when another renewal of the same phone app sign-in was faster: the caller starts again with the new state. */
  private async renewSession(payload: RefreshPayload, tokenExpired: boolean, ctx: LoginContext) {
    const session = await this.prisma.session.findUnique({ where: { id: payload.sid } });
    if (!session || session.userId !== payload.sub) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const refuse = (message = 'Invalid refresh token') => this.refuseRenewal(session, payload.refreshId, ctx, message);
    if (session.revokedAt) return refuse();
    if (session.expiresAt && session.expiresAt.getTime() < Date.now()) return refuse('Refresh token expired');

    const matches = await bcrypt.compare(payload.refreshId, session.refreshHash);
    const answerWasLost = !matches && (await this.isLostAnswer(session, payload.refreshId, ctx));
    // The renewal moved the end of the sign-in, so a lost answer counts also after the replaced token's own time.
    if (tokenExpired && !answerWasLost) return refuse();
    if (!matches && !answerWasLost) {
      // Bad refreshId on a valid session id → likely replay. Revoke ALL active
      // sessions for this user so an attacker who stole one cookie can't keep
      // refreshing.
      await this.prisma.session.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.forgetPhones(session.userId);
      this.alert(session.userId, 'token_reuse', ctx);
      return refuse();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: session.userId },
      include: { role: true },
    });
    if (!user || !user.isActive || user.onboardingRequired) return refuse();

    // A phone-app session refreshes only from its own device; a copied token used elsewhere
    // (or without the app headers) ends the session.
    const isApp = isPhoneApp(session.client);
    const isHrApp = session.client === HR_APP_CLIENT;
    if (isApp && (!ctx.deviceId || ctx.deviceId !== session.deviceId)) {
      await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('Invalid refresh token');
    }

    // The session's active company; a session without one (opened before the person had a
    // workspace) takes their last-used one.
    // A suspended company ends the refresh with WORKSPACE_SUSPENDED (release 4).
    const activeCompanyId = session.activeCompanyId ?? (await TenantContext.runWithSystemAccess(() => lastUsableCompanyId(this.prisma, user.id)));
    await assertCompanyOpen(this.prisma, activeCompanyId);
    const role = await this.roleForPolicy(user, activeCompanyId);
    await this.applySecurityPolicy({ ...user, role }, storedSignInMethod(session.authMethod), user);
    const policy = await this.sessionPolicy(activeCompanyId);
    const idleFor = inactiveMs(session.lastSeenAt, ctx.idleMs);
    // The phone app locks itself after time away instead of being signed out; its session
    // still ends after MOBILE_REFRESH_EXPIRES without use (the sliding expiry above). When it
    // cannot lock (lock off, no screen lock: X-App-Lock: off) it has an idle limit: the workspace's,
    // or 12 hours when the workspace sets none (idleTimeoutHoursFor).
    const idleHours = idleTimeoutHoursFor(policy, { phoneApp: isApp, appLockOff: ctx.appLockOff === true });
    if (idleHours > 0 && idleFor > idleHours * 3600_000) {
      await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      const message = `Signed out after ${idleHours} hours without activity. Please sign in again.`;
      throw isApp ? signInEnded('SIGNED_OUT', message) : new UnauthorizedException(message);
    }

    // HR app: the role may have become a paid one since the last use; the sign-in ends as that role's would.
    if (isHrApp && this.phoneSessionEnd(HR_APP_CLIENT, activeCompanyId ? role.name : null, session.createdAt, session.lastSeenAt).getTime() <= Date.now()) {
      await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw signInEnded('SIGNED_OUT');
    }
    // A phone app may send the same token again after this refusal, so it comes before the token is replaced.
    if (isApp) assertAppCanGoOn(user.onboardingStage, ctx.capabilities);

    // Issue the new secret BEFORE rotating, then atomic compare-and-swap on the
    // OLD hash. Replays of the old cookie observe count=0 and are rejected.
    const newRefreshId = randomUUID();
    const newRefreshHash = await bcrypt.hash(newRefreshId, this.bcryptRounds());
    const now = new Date();
    // Phone app: each refresh moves the end date forward, never past the maximum age.
    const appExpiresAt = isPhoneApp(session.client) ? this.phoneSessionEnd(session.client, activeCompanyId ? role.name : null, session.createdAt, now) : null;
    // Browser and desktop: each refresh moves the end date forward, so the session lasts
    // until the person logs out (or stays away for the whole JWT_REFRESH_EXPIRES window).
    const expiresAt = appExpiresAt ?? new Date(now.getTime() + this.refreshTtlMs());
    const prepareAnswer = async () => {
      const sessionUser = await this.toSessionUser(user as SessionUserRecord, activeCompanyId);
      const accessToken = await this.signAccessToken({
        userId: user.id,
        sessionId: session.id,
        email: user.email,
        roleName: sessionUser.role,
        passwordChangedAt: user.passwordChangedAt,
        companyId: activeCompanyId,
        deviceId: isPhoneApp(session.client) ? session.deviceId : null,
      });
      const refreshCookieValue = await this.jwt.signAsync(
        { sub: user.id, sid: session.id, refreshId: newRefreshId } satisfies RefreshPayload,
        {
          secret: this.config.getOrThrow<string>('REFRESH_SECRET'),
          expiresIn: appExpiresAt ? secondsUntil(appExpiresAt, now) : this.refreshTtl(),
        },
      );
      return { accessToken, refreshCookieValue, sessionId: session.id, user: sessionUser };
    };
    // Phone apps: everything that can fail comes before the token is replaced.
    const prepared = isApp ? await prepareAnswer() : null;
    const rotated = await this.prisma.session.updateMany({
      // Phone apps: a change of company under way is not undone; the renewal starts again in the new one.
      where: { id: session.id, refreshHash: session.refreshHash, revokedAt: null, ...(isApp ? { activeCompanyId: session.activeCompanyId } : {}) },
      data: {
        expiresAt,
        refreshHash: newRefreshHash,
        // A lost answer keeps the first token and its time: the one that got lost is the one that is dead.
        ...(isApp && !answerWasLost ? { previousRefreshHash: session.refreshHash, refreshReplacedAt: now } : {}),
        // The last real activity: now, less what the browser reports as idle.
        lastSeenAt: new Date(Date.now() - (ctx.idleMs ?? 0)),
        ip: ctx.ip ?? session.ip,
        userAgent: ctx.userAgent?.slice(0, 512) ?? session.userAgent,
        activeCompanyId,
      },
    });
    if (rotated.count === 0 && isApp) return null;
    if (rotated.count === 0) {
      // Lost the race or someone else already rotated. Either way, revoke and
      // force a new login — never re-use a refreshId.
      await this.prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token already used');
    }

    return prepared ?? prepareAnswer();
  }

  /** The answer to the last renewal may never have arrived: the phone then sends the token it replaced once more. */
  private async isLostAnswer(session: Session, refreshId: string, ctx: LoginContext): Promise<boolean> {
    if (!isOnItsPhone(session, ctx) || !session.previousRefreshHash || !session.refreshReplacedAt) return false;
    if (Date.now() - session.refreshReplacedAt.getTime() > LOST_ANSWER_MS) return false;
    return bcrypt.compare(refreshId, session.previousRefreshHash);
  }

  /** Refuses a renewal. Only a phone app that holds the real token, on its own phone, hears why the sign-in ended. */
  private async refuseRenewal(session: Session, refreshId: string, ctx: LoginContext, message: string): Promise<never> {
    if (!isOnItsPhone(session, ctx)) throw new UnauthorizedException(message);
    const { refreshHash, previousRefreshHash } = session;
    const holdsToken = (await bcrypt.compare(refreshId, refreshHash)) || Boolean(previousRefreshHash && (await bcrypt.compare(refreshId, previousRefreshHash)));
    if (!holdsToken) throw new UnauthorizedException(message);
    const end = await this.endOf(session);
    throw signInEnded(end, end === 'ACCESS_ENDED' && session.client === MOBILE_APP_CLIENT ? ACCESS_ENDED_NO_HR : undefined);
  }

  /** Ending a sign-in keeps no reason, so it is worked out from how the person and the phone stand now. */
  private endOf(session: Session): Promise<SignInEnd> {
    const { userId, activeCompanyId: companyId, deviceId, createdAt, client } = session;
    const isHrApp = client === HR_APP_CLIENT;
    return TenantContext.runWithSystemAccess(async () => {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { isActive: true, memberships: { where: { status: MembershipStatus.ACTIVE }, select: { companyId: true, company: { select: { suspendedAt: true, isActive: true } } } } },
      });
      // A suspended company does not end this person's place in it, but it is no place to go on either.
      const goesOn = user?.memberships.some((m) => m.companyId === companyId || (m.company.isActive && !m.company.suspendedAt));
      // The other phone app also signs in before a workspace exists: nothing has been taken from such a person.
      if (!isHrApp && !companyId && user?.isActive) return 'SIGNED_OUT';
      if (!user?.isActive || !goesOn) return 'ACCESS_ENDED';
      // Only the HR app's phones are listed, and taken off one by one.
      if (!isHrApp || !companyId || !deviceId) return 'SIGNED_OUT';
      const removed = await this.prisma.staffPhone.findFirst({
        where: { companyId, userId, deviceId, state: StaffPhoneState.REMOVED, removedAt: { gte: createdAt } },
        select: { id: true },
      });
      return removed ? 'PHONE_SIGNED_OUT' : 'SIGNED_OUT';
    });
  }

  async getSessionIdFromRefreshToken(refreshToken: string | undefined): Promise<string | null> {
    if (!refreshToken) return null;
    try {
      const payload = await this.jwt.verifyAsync<RefreshPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('REFRESH_SECRET'),
      });
      return payload.sid ?? null;
    } catch {
      return null;
    }
  }

  async logout(userId: string, sessionId?: string | null) {
    if (sessionId) {
      await this.prisma.session.updateMany({
        where: { id: sessionId, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      // Signing a phone out removes its step-up key (mobile A10); the next sign-in registers a new one.
      const session = await this.prisma.session.findUnique({ where: { id: sessionId }, select: { client: true, deviceId: true } });
      if (isPhoneApp(session?.client) && session?.deviceId) await this.forgetStepUpKeys(userId, session.deviceId);
      return;
    }
    // Fallback for callers without a session id (e.g. legacy tokens).
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Signs the person out of the HR app on one phone. Their other sign-ins go on. */
  async signOutHrPhone(userId: string, deviceId: string) {
    await this.prisma.session.updateMany({
      where: { userId, client: HR_APP_CLIENT, deviceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.forgetStepUpKeys(userId, deviceId);
  }

  async listSessions(userId: string) {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null },
      orderBy: { lastSeenAt: 'desc' },
      select: {
        id: true,
        ip: true,
        userAgent: true,
        deviceName: true,
        client: true,
        createdAt: true,
        lastSeenAt: true,
        expiresAt: true,
        restoredFromId: true,
      },
    });
    return rows.map(sessionShown);
  }

  /**
   * Revokes one session. Your own always; another person's only as an org admin of
   * the company that session works in (its active company).
   */
  async revokeSession(actor: { id: string; companyId: string | null; isAdmin: boolean }, sessionId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { userId: true, activeCompanyId: true, client: true, deviceId: true },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== actor.id) {
      const sessionCompany = session.activeCompanyId ?? (await this.lastUsedCompany(session.userId));
      const sameCompany = Boolean(actor.companyId) && sessionCompany === actor.companyId;
      // Another company's session answers as not found, so its id cannot be probed.
      if (!sameCompany) throw new NotFoundException('Session not found');
      if (!actor.isAdmin) throw new ForbiddenException('Cannot revoke another user session');
    }
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
    // A phone signed out from elsewhere (e.g. lost) is forgotten too: its next number sign-in
    // asks for the code sent to the account's email.
    if (isPhoneApp(session.client) && session.deviceId) await this.forgetPhones(session.userId, session.deviceId);
    return { ok: true };
  }

  /**
   * Forgets remembered phones (mobile roadmap A5): all of the person's, or one device. Their step-up
   * keys (A10) go too, so a phone signed out from elsewhere cannot confirm sensitive actions.
   */
  private async forgetPhones(userId: string, deviceId?: string) {
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.trustedAppDevice.updateMany({ where: { userId, revokedAt: null, ...(deviceId ? { deviceId } : {}) }, data: { revokedAt: new Date() } }),
    );
    await this.forgetStepUpKeys(userId, deviceId);
  }

  private async forgetStepUpKeys(userId: string, deviceId?: string) {
    await TenantContext.runWithSystemAccess(() => this.prisma.stepUpDevice.deleteMany({ where: { userId, ...(deviceId ? { deviceId } : {}) } }));
  }

  /**
   * "Sign out everywhere else" from the phone app (mobile A11): every other session of the person,
   * their other remembered phones and step-up keys, trusted two-step devices, and the other devices'
   * notification registrations. This phone stays signed in.
   */
  async signOutEverywhereElse(userId: string, keepSessionId: string, keepDeviceId: string, ctx: LoginContext = {}) {
    const now = new Date();
    const keep = await this.prisma.session.findFirst({ where: { id: keepSessionId, userId, revokedAt: null }, select: { id: true } });
    if (!keep) throw new UnauthorizedException('Sign in again on this phone, then try again.');
    const sessions = await this.prisma.session.updateMany({ where: { userId, revokedAt: null, id: { not: keepSessionId } }, data: { revokedAt: now } });
    await TenantContext.runWithSystemAccess(async () => {
      await this.prisma.trustedAppDevice.updateMany({ where: { userId, revokedAt: null, deviceId: { not: keepDeviceId } }, data: { revokedAt: now } });
      await this.prisma.stepUpDevice.deleteMany({ where: { userId, deviceId: { not: keepDeviceId } } });
      await this.prisma.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await this.prisma.deviceRegistration.deleteMany({ where: { userId, deviceId: { not: keepDeviceId } } });
    });
    if (sessions.count > 0) this.alert(userId, 'sessions_revoked', ctx);
    return { signedOut: sessions.count };
  }

  /**
   * Ends every session working in a company (a platform-admin suspension). Sessions without a company whose owner last
   * used it are ended too. Their access tokens stop at CompanySuspensionGuard on the next request. Run with system
   * access: it spans the company's people.
   */
  async revokeAllForCompany(companyId: string): Promise<{ revoked: number }> {
    const members = await this.prisma.companyMembership.findMany({ where: { companyId }, select: { userId: true } });
    const legacyUsers: string[] = [];
    for (const m of members) if ((await this.lastUsedCompany(m.userId)) === companyId) legacyUsers.push(m.userId);
    const result = await this.prisma.session.updateMany({
      where: { revokedAt: null, OR: [{ activeCompanyId: companyId }, ...(legacyUsers.length ? [{ activeCompanyId: null, userId: { in: legacyUsers } }] : [])] },
      data: { revokedAt: new Date() },
    });
    return { revoked: result.count };
  }

  /**
   * Ends every session the person has, in every company (Control Center "end all sessions", MFA reset). Unlike
   * revokeAllForUser this is not limited to one company. Access tokens issued before now are refused at once
   * (users.sessions_revoked_at, checked by JwtStrategy). Remembered phones, step-up keys, trusted two-step devices and
   * push registrations go too, so no device skips a check on its next sign-in. Sends no email: the caller decides.
   */
  async endEverySession(userId: string): Promise<{ revoked: number }> {
    const now = new Date();
    return TenantContext.runWithSystemAccess(async () => {
      const result = await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await this.prisma.user.update({ where: { id: userId }, data: { sessionsRevokedAt: now } });
      await this.prisma.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await this.prisma.deviceRegistration.deleteMany({ where: { userId } });
      await this.forgetPhones(userId);
      return { revoked: result.count };
    });
  }

  /** Clears a sign-in lockout (failed passwords or codes). The person signs in normally afterwards. */
  async unlockAccount(userId: string): Promise<void> {
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0, lockedUntil: null } }),
    );
  }

  /**
   * Revokes a member's sessions in the admin's own company: those working in it. Their
   * sessions in other companies they belong to are not this admin's to end.
   */
  async revokeAllForUser(userId: string, companyId: string | null) {
    const target = companyId
      ? await this.prisma.user.findFirst({ where: { id: userId, ...memberOf(companyId, { statuses: [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED], staff: 'include' }) }, select: { id: true } })
      : null;
    if (!target || !companyId) {
      throw new NotFoundException('User not found');
    }
    // A session without a company (opened before the person had a workspace) belongs to
    // their last-used one.
    const legacy = (await this.lastUsedCompany(userId)) === companyId;
    const result = await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, OR: [{ activeCompanyId: companyId }, ...(legacy ? [{ activeCompanyId: null }] : [])] },
      data: { revokedAt: new Date() },
    });
    await this.forgetPhones(userId);
    if (result.count > 0) void this.securityEvents?.record({ kind: 'sessions_revoked', userId, companyId, detail: 'workspace_admin' });
    return { revoked: result.count };
  }

  /**
   * Admin -> Sessions and security (B1.2): each active person in the company with
   * their role, two-step status and live sessions, newest activity first.
   */
  /** The company's session rules (idle timeout, session limit); defaults without a company. */
  async sessionPolicy(companyId: string | null): Promise<SessionPolicy> {
    if (!companyId) return sessionPolicyFrom([]);
    const rows = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companySetting.findMany({
        where: { companyId, key: { in: [IDLE_TIMEOUT_KEY, MAX_SESSIONS_KEY] } },
        select: { key: true, value: true },
      }),
    );
    return sessionPolicyFrom(rows);
  }

  async updateSessionPolicy(companyId: string, policy: SessionPolicy): Promise<SessionPolicy> {
    for (const [key, value] of [
      [IDLE_TIMEOUT_KEY, policy.idleTimeoutHours],
      [MAX_SESSIONS_KEY, policy.maxSessionsPerUser],
    ] as const) {
      await this.prisma.companySetting.upsert({
        where: { companyId_key: { companyId, key } },
        create: { companyId, key, value: String(value) },
        update: { value: String(value) },
      });
    }
    return this.sessionPolicy(companyId);
  }

  /** With a session limit set, signs out the person's least recently used sessions beyond it. */
  private async enforceSessionLimit(userId: string, keepId: string, companyId: string | null) {
    // The limit of the company the new session works in.
    const { maxSessionsPerUser } = await this.sessionPolicy(companyId);
    if (maxSessionsPerUser <= 0) return;
    const active = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, id: { not: keepId } },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true },
    });
    const extra = active.slice(Math.max(0, maxSessionsPerUser - 1)).map((s) => s.id);
    if (extra.length) {
      await this.prisma.session.updateMany({ where: { id: { in: extra } }, data: { revokedAt: new Date() } });
    }
  }

  /**
   * Separation of duties (B1.2): in the last 90 days, did one person post every
   * journal entry and also decide every approval? Null when duties are shared.
   */
  async separationOfDuties(companyId: string, now = new Date()) {
    const since = new Date(now.getTime() - 90 * 24 * 3600_000);
    const [posters, approvers] = await Promise.all([
      this.prisma.journalEntry.groupBy({
        by: ['createdById'],
        where: { companyId, status: 'POSTED', createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.approvalRequest.groupBy({
        by: ['assignedTo'],
        where: { companyId, status: { in: ['APPROVED', 'REJECTED'] }, updatedAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    if (posters.length !== 1 || approvers.length !== 1) return null;
    const personId = posters[0].createdById;
    if (!personId || personId !== approvers[0].assignedTo) return null;
    const person = await this.prisma.user.findUnique({ where: { id: personId }, select: { id: true, name: true } });
    return person
      ? { userId: person.id, name: person.name, journals: posters[0]._count._all, approvals: approvers[0]._count._all }
      : null;
  }

  async securityOverview(companyId: string) {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, ...memberOf(companyId) },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        email: true,
        mfaEnabled: true,
        lastLoginAt: true,
        role: { select: { name: true } },
        memberships: { where: { companyId }, select: { role: { select: { name: true } } }, take: 1 },
        // Sessions working in this company (and older ones from before the active company).
        sessions: {
          where: { revokedAt: null, AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, { OR: [{ activeCompanyId: companyId }, { activeCompanyId: null }] }] },
          orderBy: { lastSeenAt: 'desc' },
          select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true, restoredFromId: true },
        },
      },
    });
    const [policy, soleOperator] = await Promise.all([this.sessionPolicy(companyId), this.separationOfDuties(companyId)]);
    return {
      policy,
      soleOperator,
      users: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: roleInCompany(u).name,
        mfaEnabled: u.mfaEnabled,
        mfaRequired: mfaRequiredFor(roleInCompany(u).name),
        lastLoginAt: u.lastLoginAt,
        sessions: u.sessions.map(sessionShown),
      })),
    };
  }

  async me(userId: string, companyId?: string | null) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException();
    }
    return this.toSessionUser(user as SessionUserRecord, companyId === undefined ? await this.lastUsedCompany(userId) : companyId);
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
    avatar?: Express.Multer.File,
    permissions: string[] = [],
    /** The company and home shop of the request (the signed-in person's active membership). */
    at: { companyId: string | null; shopId: string | null } = { companyId: null, shopId: null },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException();
    }

    const nextName = dto.name?.trim() || undefined;
    const nextShopName = dto.shopName?.trim() || undefined;
    // Renaming the shop is a shop:write action, not a personal-profile one.
    if (nextShopName && !permissions.includes('shop:write') && !permissions.includes('*')) {
      throw new ForbiddenException('Missing permission: shop:write');
    }
    const nextAvatarUrl = avatar ? await this.avatarStorage.store(userId, avatar, at.companyId) : undefined;

    const hasChange = !!(nextName || nextShopName || avatar);
    if (!hasChange) {
      return this.me(userId, at.companyId);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const userData: Record<string, unknown> = {};
      if (nextName) userData.name = nextName;
      if (nextAvatarUrl) userData.avatarUrl = nextAvatarUrl;
      if (Object.keys(userData).length > 0) {
        await tx.user.update({ where: { id: userId }, data: userData });
      }

      if (nextShopName && at.shopId) {
        await tx.shop.update({
          where: { id: at.shopId },
          data: { shopName: nextShopName, updatedById: userId },
        });
      }

      return tx.user.findUnique({
        where: { id: userId },
        include: { role: true },
      });
    });

    if (!updated) {
      throw new UnauthorizedException();
    }

    return await this.toSessionUser(updated as SessionUserRecord, at.companyId);
  }

  async updatePassword(userId: string, dto: UpdatePasswordDto, ctx: LoginContext = {}) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException();
    }
    const ok = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    await this.replacePassword(userId, user.passwordHash, dto.newPassword);
    this.alert(userId, 'password_changed', ctx);
    return { ok: true };
  }

  /** Replaces the password that was checked, and no newer one. */
  private async replacePassword(userId: string, checkedHash: string, nextPassword: string) {
    const newHash = await bcrypt.hash(nextPassword, this.bcryptRounds());
    const passwordChangedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const replaced = await tx.user.updateMany({
        where: { id: userId, isActive: true, passwordHash: checkedHash },
        data: { passwordHash: newHash, passwordChangedAt, failedLoginCount: 0, lockedUntil: null },
      });
      if (replaced.count !== 1) throw new UnauthorizedException('Current password is incorrect');
      // Revoke every active session so prior cookies cannot be replayed.
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: passwordChangedAt } });
      await tx.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: passwordChangedAt } });
    });
    // Remembered phones too: a number sign-in on any of them asks for the emailed code again.
    await this.forgetPhones(userId);
  }

  /**
   * Owners, admins and accountants must use an authenticator app (MFA_REQUIRED_ROLES). One
   * who has not enrolled yet still gets a session, but it is held at the
   * SECURITY stage, so OnboardingAccessGuard serves only enrollment until they
   * finish; the stage they were at is kept and restored afterwards. Applied on
   * every sign-in path (password, Google, invite, reset) and on refresh, so
   * existing sessions pick the policy up too. Updates `user` to match.
   */
  private async applySecurityPolicy(user: {
    id: string;
    role: { name: RoleName };
    mfaEnabled: boolean;
    onboardingStage: OnboardingStage;
    securityReturnStage: OnboardingStage | null;
  }, method: SignInMethod = 'password', target: object = user): Promise<void> {
    const update = securityStageUpdateFor(user, method);
    if (!update) return;
    await this.prisma.user.update({ where: { id: user.id }, data: update });
    Object.assign(target, update);
  }

  /**
   * For the account-security prompts: two-step verification state (recommended for the
   * roles that would otherwise be required to use it) and the connected Google account.
   */
  async accountSecurity(userId: string, roleName: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const google = await this.prisma.oAuthAccount.findUnique({ where: { userId_provider: { userId, provider: 'google' } } });
    return {
      mfaEnabled: user.mfaEnabled,
      mfaRecommended: mfaRecommendedFor(roleName as RoleName),
      // The role must keep two-step on (MFA_REQUIRED_ROLES): the phone hides "Turn off" (P12).
      mfaRequired: mfaRequiredFor(roleName as RoleName),
      googleConnected: Boolean(google),
      googleEmail: google?.verifiedEmail ?? null,
      phone: user.phoneE164 ? maskPhone(user.phoneE164) : null,
    };
  }

  /**
   * Before a sign-in comes back on a new phone: the one it is carried over from must still stand. The person's row comes
   * first, as a change of the password begins with it too: whichever is later sees what the other one did.
   */
  private async holdForRestore(tx: Prisma.TransactionClient, userId: string, oldSessionId: string): Promise<void> {
    await tx.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
    const old = await tx.session.findFirst({ where: { id: oldSessionId, userId, revokedAt: null }, select: { id: true } });
    if (!old) throw signInEnded('SIGNED_OUT');
  }

  /** Issue tokens for a person who has proven who they are (password, Google, invite, MFA), or whose sign-in comes back. */
  /** `onlyCompanyId`: open this company and no other (a code HR showed). */
  async issueSessionForUser(userId: string, ctx: LoginContext = {}, onlyCompanyId?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is not active');
    }
    if (user.onboardingRequired) throw new UnauthorizedException('Complete Google onboarding and verified checkout before opening this workspace.');

    // The workspace this sign-in opens: the most recently used one.
    let companyId: string | null = null;
    let closed: unknown = null;
    try {
      companyId = onlyCompanyId ? await this.openCompanyOf(user.id, onlyCompanyId) : await this.chooseSignInCompany(user.id);
    } catch (error) {
      closed = error;
    }
    // In the HR app, a person without an open company joins the one that invited the number they just proved.
    if (!companyId && ctx.client === HR_APP_CLIENT && ctx.method === 'phone' && this.staffJoin) {
      companyId = await this.staffJoin.joinWithoutCompany(user.id, ctx);
      if (companyId && user.onboardingStage !== OnboardingStage.SECURITY) user.onboardingStage = OnboardingStage.DONE;
    }
    if (!companyId && closed) throw closed;
    // A Google sign-up has no workspace until a plan is chosen: its session is limited
    // to the onboarding routes by OnboardingAccessGuard. Everyone else needs a company.
    const preWorkspace = user.onboardingStage === OnboardingStage.PROFILE || user.onboardingStage === OnboardingStage.PLAN;
    if (!companyId && !preWorkspace) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'NO_WORKSPACE',
        message: 'You are not a member of any workspace any more. Ask an administrator to invite you again.',
      });
    }
    await this.applySecurityPolicy({ ...user, role: await this.roleForPolicy(user, companyId) }, ctx.method, user);
    // A sign-in that came back may not set up two-step (HrDoor.assertMayAddWayIn), so it does not open at that step in any app.
    if (ctx.restoredFrom) assertAppCanGoOn(user.onboardingStage, undefined);

    const sessionUser = await this.toSessionUser(user as SessionUserRecord, companyId);
    const sessionId = randomUUID();
    const accessToken = await this.signAccessToken({
      userId: user.id,
      sessionId,
      email: user.email,
      roleName: sessionUser.role,
      passwordChangedAt: user.passwordChangedAt,
      companyId,
      deviceId: isPhoneApp(ctx.client) ? ctx.deviceId : null,
    });

    // Phone-number and Google sign-ins on the phone app, and the ones that come back, have their own new-phone notice.
    const checkDevice = !ctx.restoredFrom && (!isPhoneApp(ctx.client) || (ctx.method ?? 'password') === 'password');
    const familiar = checkDevice && this.securityAlerts ? await this.isFamiliarDevice(user.id, ctx).catch(() => true) : true;

    // Create session and log LOGIN in same transaction

    const result = await this.prisma.$transaction(async (tx) => {
      if (ctx.restoredFrom) await this.holdForRestore(tx, user.id, ctx.restoredFrom.id);
      const session = await this.issueSession(sessionId, user.id, ctx, companyId, sessionUser.role);

      // No password or code was right when a sign-in comes back, so a lock after wrong ones stays.
      if (!ctx.restoredFrom) {
        await tx.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null },
        });
      }

      // Log successful login in same transaction
      await this.audit.log(
        {
          companyId,
          userId: user.id,
          action: AuditAction.LOGIN,
          ipAddress: ctx.ip ?? null,
          userAgent: ctx.userAgent ?? null,
          deviceId: ctx.deviceId ?? null,
          metadata: {
            attemptSource: AttemptSource.MOBILE,
            ...(ctx.restoredFrom ? { restored: true } : {}),
          },
          requestId: ctx.requestId,
        },
        tx,
      );

      return session;
    });

    this.logger.log(
      JSON.stringify({
        requestId: ctx.requestId,
        event: 'LOGIN_SUCCESS',
        userId: user.id,
        companyId,
      }),
    );
    if (!familiar) this.alert(user.id, 'new_sign_in', ctx, { method: ctx.method ?? 'password' });
    // Platform admins' sign-ins go to the platform trail too (never fails the sign-in).
    if (sessionUser.isPlatformAdmin) {
      await this.platformAudit?.logPlatformAction({
        userId: user.id,
        adminEmail: user.email,
        action: 'platform_admin_sign_in',
        auditAction: AuditAction.LOGIN,
        entityType: 'User',
        entityId: user.id,
        extra: { method: ctx.method ?? 'password', mfa: Boolean(user.mfaEnabled) && !ctx.restoredFrom, ...(ctx.restoredFrom ? { restored: true } : {}) },
      });
    }

    return {
      accessToken,
      refreshCookieValue: result.refreshToken,
      sessionId: result.sessionId,
      user: sessionUser,
    };
  }
}
