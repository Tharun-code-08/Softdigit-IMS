import { AuditAction, ChannelLinkStatus, ChatChannel, MembershipStatus, type Prisma, type Role, RoleName, type Shop } from '@prisma/client';
import { NO_HR_MARKS, NOT_FOR_HR } from '../../common/auth/hr-marks';
import { HrDoor } from '../../common/auth/hr-door.service';
import { HrOffice, worksForHr } from '../../common/auth/hr-office.service';
import { assertNotHiddenLogin } from '../../common/auth/hidden-pay';
import { assertMayTouchLogin, lockPlace, payLoginRefusal, placeIn, seesPayIn } from '../../common/auth/pay-logins';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import type { RequestUser } from '../../common/types/request-user';
import { assertCompanyId } from '../../common/utils/assert-company-id';
import {
  LOCKED_ROLES,
  assertValidPermissions,
  loadRolePermissionOverrides,
  resolveRolePermissions,
  rolePermissionsKey,
} from '../../common/auth/role-permissions';
import { holdsPermission, OWNER_GRANTED_PERMISSIONS, withComplianceTwins } from '../../common/auth/permission-catalog';
import { assertStepUp } from '../../common/auth/step-up';
import { companyIsGuestHouse } from '../../common/business-template';
import { describeMailFailure } from '../../common/mail/mail-failure';
import { MailService } from '../../common/mail/mail.service';
import { buildUserInviteAcceptUrl } from '../../common/mail/portal-url';
import { assertNotPlatformAdminEmail, isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { requestFingerprint } from '../../common/utils/idempotency';
import { replayOr, saveSlot } from '../../common/utils/saves';
import { assertUserInTenant, shopIdsForUser, userListWhere } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SubscriptionService } from '../billing/subscription.service';
import { CreateUserDto } from './dto/create-user.dto';
import { InviteUserDto } from './dto/invite-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { userInviteDefaults } from '../email-notifications/email-notifications.outbound';
import { lastUsedCompanyId, memberOf } from '../../common/auth/company-members';
import { endHrCodeSessions, endSessionsIn } from '../../common/auth/company-sessions';
import { hasRealEmail } from '../../common/auth/no-email';
import { TenantContext } from '../../common/tenant/tenant-context';
import { SecurityAlertsService } from '../auth/security-alerts.service';
import { AccountEmailsService } from '../auth/account-emails.service';
import { pickAgain } from '../hr-leave/request-moves';
import { forgetSend, holdSend, type InvitationSave, markSending, markSent, sentBefore, type SentInvitation } from './invitation-save';
import { openIn } from './user-invitations.service';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
/** Each one is a way into the company that somebody else holds, until it ends. */
const MAX_OPEN_INVITATIONS = 50;

/** Credential columns that must never leave the API. */
const USER_SECRET_FIELDS = {
  passwordHash: true,
  refreshTokenHash: true,
  mfaSecretEncrypted: true,
  loginProvenAt: true,
  loginProvenFor: true,
  mfaOwnSince: true,
} as const;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly subscriptions: SubscriptionService,
    private readonly emailNotifications: EmailNotificationsService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly hrOffice: HrOffice,
    @Optional() private readonly securityAlerts?: SecurityAlertsService,
    @Optional() private readonly accountEmails?: AccountEmailsService,
    private readonly hrDoor?: HrDoor,
  ) {}

  /**
   * WhatsApp-agent auth is cached per phone number (wa:auth:*, 5-min TTL).
   * Any change to role/active state must drop those keys so the very next
   * message re-loads permissions instead of riding out the TTL.
   */
  private async invalidateWhatsAppAuthCache(userId: string): Promise<void> {
    try {
      const links = await this.prisma.userChannelLink.findMany({
        where: { userId, channel: ChatChannel.WHATSAPP, status: ChannelLinkStatus.ACTIVE },
        select: { phoneNumber: true },
      });
      if (links.length === 0) return;
      await this.redis.del(...links.map((l) => `wa:auth:${l.phoneNumber}`));
    } catch {
      // Cache invalidation is best-effort; the 5-min TTL bounds staleness.
    }
  }

  private bcryptRounds() {
    const value = Number(this.config.get('BCRYPT_ROUNDS') ?? 12);
    return Number.isFinite(value) && value >= 10 && value <= 14 ? value : 12;
  }

  /** Include the user's membership in this company, with its role and home shop. */
  private withMembership(companyId: string | null) {
    // No company: match nothing, so the person is shown as stored.
    return { memberships: { where: { companyId: companyId ?? NO_COMPANY }, include: { role: true, defaultShop: true }, take: 1 } } as const;
  }

  /**
   * A person as this company sees them: their role and home shop HERE (the membership).
   * The response keeps its shape (roleId, role, shopId, shop).
   *
   * `updatedAt` is of the account; `membershipUpdatedAt` of their place here. That one also moves when the person opens
   * the company: an unchanged time means an unchanged place, but a later one does not mean that somebody changed it.
   */
  private present<U extends { isActive: boolean; roleId: string; role: Role; memberships: Array<{ status: MembershipStatus; roleId: string; defaultShopId: string | null; role: Role; defaultShop: Shop | null; updatedAt: Date }> }>(user: U) {
    const { memberships, ...rest } = user;
    const membership = memberships[0];
    if (!membership) return { ...rest, shopId: null as string | null, shop: null as Shop | null, membershipUpdatedAt: null as Date | null };
    // Active here = the account is enabled AND their membership in this company is ACTIVE.
    return { ...rest, isActive: rest.isActive && membership.status === MembershipStatus.ACTIVE, roleId: membership.roleId, role: membership.role, shopId: membership.defaultShopId, shop: membership.defaultShop, membershipUpdatedAt: membership.updatedAt };
  }

  /**
   * Whether this company is the person's last-used one. Their sessions without a company
   * (opened before they had a workspace) count as working there. Memberships span
   * companies, so this reads with system access; call it before changing the membership.
   */
  private async lastUsedHere(userId: string, companyId: string | null): Promise<boolean> {
    if (!companyId) return false;
    return (await TenantContext.runWithSystemAccess(() => lastUsedCompanyId(this.prisma, userId))) === companyId;
  }

  private isOwner(user: RequestUser) {
    return user.role === RoleName.OWNER;
  }

  private isOrgAdmin(user: RequestUser) {
    return user.role === RoleName.OWNER || user.role === RoleName.ADMIN;
  }

  private isAdmin(user: RequestUser) {
    return this.isOrgAdmin(user);
  }

  private assertCanManageShop(actor: RequestUser, targetShopId: string | null | undefined) {
    if (targetShopId) {
      assertUserInTenant(actor, targetShopId);
      return;
    }
    if (actor.tenantShopIds && actor.tenantShopIds.length > 0) {
      throw new ForbiddenException('Operation requires a shop in your organisation');
    }
  }

  private normalizeRoleName(roleName: string): RoleName | string {
    const normalized = roleName.toUpperCase().trim();
    const aliasMap: Record<string, RoleName> = {
      SHOP_MANAGER: RoleName.INVENTORY_MANAGER,
      SHOP_STAFF: RoleName.WAREHOUSE_STAFF,
      WAREHOUSE_STAFF: RoleName.WAREHOUSE_STAFF,
      PURCHASE_MANAGER: RoleName.PURCHASE_MANAGER,
      SALES: RoleName.SALES,
      EMPLOYEE: RoleName.EMPLOYEE,
      VIEWER: RoleName.VIEWER,
      VENDOR: RoleName.VENDOR,
      OWNER: RoleName.OWNER,
    };
    if (normalized === 'SHOP_USER') return RoleName.WAREHOUSE_STAFF;
    return aliasMap[normalized] ?? normalized;
  }

  private inviteTtlMs() {
    const hours = Number(this.config.get('INVITE_TTL_HOURS') ?? 72);
    return Math.max(1, hours) * 60 * 60 * 1000;
  }

  private async resolveRoleId(roleIdOrName: string): Promise<string> {
    const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (uuidLike.test(roleIdOrName)) return roleIdOrName;
    const targetName = this.normalizeRoleName(roleIdOrName);
    const role = await this.prisma.role.findFirst({ where: { name: targetName as RoleName } });
    if (!role) throw new NotFoundException('Role not found');
    return role.id;
  }

  /** Whether a role gives, in this company, something only the Owner can give (salaries, bank numbers). */
  private async holdsOwnerGranted(companyId: string | null, role: { name: RoleName; permissions?: unknown }) {
    const held = await resolveRolePermissions(this.prisma, companyId, { name: role.name, permissions: role.permissions });
    return OWNER_GRANTED_PERMISSIONS.some((permission) => holdsPermission(held, permission));
  }

  /** An Admin could otherwise make themselves an Accountant, and read every salary. For a login that exists: pay-logins.ts. */
  private async assertMayGiveRole(actor: RequestUser, role: { name: RoleName; permissions?: unknown }) {
    if (this.isOwner(actor) || !(await this.holdsOwnerGranted(actor.companyId, role))) return;
    throw new ForbiddenException('This role can see salaries. Only the organisation owner can give it.');
  }

  /**
   * Asked again in the write, one change to a person at a time: the Owner may be giving this person HR in the same
   * moment. A role that sees salaries counts also when it is taken away, in a company with an HR role.
   */
  private async assertMayChangeLogin(tx: Prisma.TransactionClient, actor: RequestUser, userId: string, touchesLogin: boolean): Promise<void> {
    const companyId = assertCompanyId(actor);
    await lockPlace(tx, companyId, userId);
    await assertNotHiddenLogin(tx, actor, companyId, userId);
    const place = await placeIn(tx, companyId, userId);
    if (!place || !seesPayIn(place)) return;
    if (touchesLogin || place.isHr || place.seesPay || (await this.hrOffice.rulesFor(actor)).isOn) throw payLoginRefusal();
  }

  /** Somebody in HR may have a second login, for the HR app, on their own staff record: only the Owner changes it. */
  private async assertNotOwnOtherLogin(actor: RequestUser, userId: string): Promise<void> {
    if (!actor.ownEmployeeId || !actor.companyId) return;
    const record = await this.prisma.employee.findFirst({ where: { companyId: actor.companyId, userId }, select: { id: true, userId: true } });
    if (record) (await this.hrOffice.rulesFor(actor)).assertNotOwn(record);
  }

  /** Refuses a role this actor may not give; returns its name, for the plan limit. */
  private async assertRoleAssignable(actor: RequestUser, roleId: string, currentRoleId?: string): Promise<RoleName> {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found');
    // The form always sends the role; one that does not change gives nothing.
    if (roleId !== currentRoleId && role.name !== RoleName.OWNER) await this.assertMayGiveRole(actor, role);

    // Somebody who already has it keeps it when the workspace's template changes later.
    if (role.name === RoleName.SUPERVISOR && roleId !== currentRoleId) await this.assertGuestHouse(actor);

    // A staff login takes no paid place, so turning a user into one here would get around the plan limit.
    if (role.name === RoleName.STAFF) {
      throw new ForbiddenException('Staff logins are given from the employee page');
    }

    if (role.name === RoleName.OWNER) {
      if (!this.isOwner(actor)) {
        throw new ForbiddenException('Only the organisation owner can assign the Owner role');
      }
      return role.name;
    }

    if (role.name === RoleName.ADMIN) {
      if (!this.isOrgAdmin(actor)) {
        throw new ForbiddenException('Only an administrator can assign the Admin role');
      }
      return role.name;
    }

    if (!this.isOrgAdmin(actor)) {
      throw new ForbiddenException('Insufficient privileges to assign this role');
    }
    return role.name;
  }

  /** The Supervisor role belongs to the Guest house template. */
  private async assertGuestHouse(actor: RequestUser): Promise<void> {
    if (await companyIsGuestHouse(this.prisma, actor.companyId)) return;
    throw new ForbiddenException('The Supervisor role is only for workspaces on the Guest house template');
  }

  async listRoles(actor: RequestUser) {
    const isGuestHouse = await companyIsGuestHouse(this.prisma, actor.companyId);
    // Staff logins are given from the employee page and have fixed rights, so companies never pick or edit that role here.
    const roles = (await this.prisma.role.findMany({ orderBy: { name: 'asc' } })).filter(
      (role) => role.name !== RoleName.STAFF && (role.name !== RoleName.SUPERVISOR || isGuestHouse),
    );
    const overrides = await loadRolePermissionOverrides(this.prisma, actor.companyId);
    return roles.map((role) => {
      const own = LOCKED_ROLES.has(role.name) ? undefined : overrides[role.name];
      const stored = Array.isArray(own) ? own : ((Array.isArray(role.permissions) ? role.permissions : []) as string[]);
      // What the role may do in effect: a list saved before Compliance had its own permissions shows them as held.
      return { ...role, permissions: withComplianceTwins(stored) };
    });
  }

  /**
   * Role rows are shared by every tenant, so edits are saved as this
   * company's override and never touch the shared row.
   */
  async updateRolePermissions(actor: RequestUser, roleName: string, permissions: string[]) {
    await this.hrDoor?.assertMayAddWayIn(actor);
    // roles:manage is checked by the controller. Someone who is not an org admin may
    // only grant permissions they hold themselves, so the permission cannot escalate (S8b).
    if (!this.isOrgAdmin(actor)) {
      const held = new Set(actor.permissions ?? []);
      const beyond = permissions.filter((p) => !held.has(p));
      if (beyond.length) throw new ForbiddenException(`You can only grant permissions you hold yourself: ${beyond.join(', ')}`);
    }
    const companyId = assertCompanyId(actor);
    const targetName = this.normalizeRoleName(roleName);
    const role = await this.prisma.role.findFirst({ where: { name: targetName as RoleName } });
    if (!role) throw new NotFoundException('Role not found');
    if (LOCKED_ROLES.has(role.name)) {
      throw new ForbiddenException(role.name === RoleName.STAFF ? 'Staff logins have fixed rights' : 'Owner and Admin permissions cannot be changed');
    }
    if (role.name === RoleName.SUPERVISOR) await this.assertGuestHouse(actor);
    assertValidPermissions(permissions);

    const overrides = await loadRolePermissionOverrides(this.prisma, companyId);
    const previous = overrides[role.name] ?? (role.permissions as string[]);
    const added = OWNER_GRANTED_PERMISSIONS.filter((p) => permissions.includes(p) && !previous.includes(p));
    const removed = OWNER_GRANTED_PERMISSIONS.filter((p) => !permissions.includes(p) && previous.includes(p));
    const hrIsOn = (await this.hrOffice.rulesFor(actor)).isOn;
    // With an HR role in the company, the Owner alone decides who sees salaries, in both directions.
    if (!this.isOwner(actor) && (added.length || (hrIsOn && removed.length))) {
      throw new ForbiddenException('Only the organisation owner can let a role see salaries, run payroll or see bank and ID numbers');
    }
    const next = { ...overrides, [role.name]: permissions };
    const key = rolePermissionsKey(companyId);
    await this.prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: next, createdById: actor.id, updatedById: actor.id },
      update: { value: next, updatedById: actor.id },
    });

    await this.audit.log({
      userId: actor.id,
      companyId,
      action: AuditAction.UPDATE,
      entityType: 'ROLE',
      entityId: role.id,
      oldValues: { permissions: previous },
      newValues: { permissions },
    });

    return { ...role, permissions: withComplianceTwins(permissions) };
  }

  private resolveShopForActor(actor: RequestUser, requestedShopId?: string | null): string | null {
    if (requestedShopId !== undefined) {
      this.assertCanManageShop(actor, requestedShopId);
      return requestedShopId ?? null;
    }

    const tenantShops = shopIdsForUser(actor);
    if (tenantShops && tenantShops.length > 0) {
      return actor.shopId ?? tenantShops[0];
    }
    if (actor.shopId) {
      return actor.shopId;
    }
    return null;
  }

  async list(actor: RequestUser) {
    const users = await this.prisma.user.findMany({
      where: userListWhere(actor),
      orderBy: { createdAt: 'desc' },
      include: { role: true, ...this.withMembership(actor.companyId) },
      omit: USER_SECRET_FIELDS,
    });
    return users.map((user) => this.present(user));
  }

  async create(actor: RequestUser, dto: CreateUserDto) {
    await this.hrDoor?.assertMayAddWayIn(actor);
    const resolvedShopId = this.resolveShopForActor(actor, dto.shopId);
    dto = { ...dto, shopId: resolvedShopId };

    if (actor.tenantShopIds && actor.tenantShopIds.length > 0) {
      if (!dto.shopId || !actor.tenantShopIds.includes(dto.shopId)) {
        throw new ForbiddenException('User must belong to your organisation');
      }
    }

    assertNotPlatformAdminEmail(dto.email, this.config);

    const exists = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });
    // A password can only be set for a new account; an existing one is invited instead.
    if (exists) throw new ConflictException('This email already has an account. Invite them instead; they join by signing in.');

    const roleId = await this.resolveRoleId(dto.roleId);
    await this.assertRoleAssignable(actor, roleId);

    const companyId = await this.subscriptions.resolveCompanyIdForUser(actor);
    const passwordHash = await bcrypt.hash(dto.password, this.bcryptRounds());
    // Check the plan limit and create in one transaction, so concurrent creates can't both pass.
    const created = await this.prisma.$transaction(async (tx) => {
      if (companyId) await this.subscriptions.assertUserLimit(companyId, tx);
      const user = await tx.user.create({
        data: {
          name: dto.name.trim(),
          email: dto.email.toLowerCase().trim(),
          passwordHash,
          roleId,
          shopId: dto.shopId ?? null,
          isActive: dto.isActive ?? true,
        },
        omit: USER_SECRET_FIELDS,
      });
      if (companyId) {
        await tx.companyMembership.upsert({
          where: { userId_companyId: { userId: user.id, companyId } },
          create: { userId: user.id, companyId, roleId, defaultShopId: dto.shopId ?? null, invitedById: actor.id },
          update: {},
        });
      }
      return this.present(await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { role: true, ...this.withMembership(companyId) },
        omit: USER_SECRET_FIELDS,
      }));
    });

    await this.audit.log({
      userId: actor.id,
      companyId: assertCompanyId(actor),
      action: AuditAction.CREATE,
      entityType: 'USER',
      entityId: created.id,
      newValues: {
        email: created.email,
        roleId: created.roleId,
        shopId: created.shopId,
        isActive: created.isActive,
      },
    });
    if (created.isActive) void this.accountEmails?.createdByAdmin(created.id, actor.id, companyId ?? null);
    return created;
  }

  /**
   * Invites somebody by email. With a key a repeat gets the answer of the first send, and one mail goes out. When the mail
   * does not go, nothing has changed: this invitation is used up, the key is free, and the link of an older one still works.
   */
  async invite(actor: RequestUser, dto: InviteUserDto, idempotencyKey?: string) {
    const email = dto.email.toLowerCase().trim();
    const save: InvitationSave = { slot: saveSlot('user-invite', actor, idempotencyKey), fingerprint: requestFingerprint(dto) };
    const { id, expiresAt } = await replayOr(() => sentBefore(this.prisma, save), () => this.sendInvitation(actor, { ...dto, email }, save));
    return { ok: true, id, email, expiresAt };
  }

  private async sendInvitation(actor: RequestUser, dto: InviteUserDto, save: InvitationSave): Promise<SentInvitation> {
    await this.hrDoor?.assertMayAddWayIn(actor);
    const { email } = dto;
    assertNotPlatformAdminEmail(email, this.config);

    // Someone with an account elsewhere can be invited: they join by signing in. Only people
    // already in THIS workspace are refused (a suspended one is reactivated from the list).
    if (actor.companyId) {
      const member = await this.prisma.user.findFirst({
        where: { email, ...memberOf(actor.companyId, { statuses: [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED], staff: 'include' }) },
        include: { memberships: { where: { companyId: actor.companyId }, select: { status: true, isHr: true, role: { select: { name: true } } }, take: 1 } },
      });
      if (member?.memberships[0]?.isHr) throw worksForHr();
      // Someone with a staff login can be invited to a paid role: joining gives them that role and takes a place.
      if (member && (member.memberships[0]?.role.name !== RoleName.STAFF || member.memberships[0].status === MembershipStatus.SUSPENDED)) {
        throw new ConflictException(member.memberships[0]?.status === MembershipStatus.SUSPENDED
          ? 'This person is already in your workspace but deactivated. Reactivate them from the list.'
          : 'This person is already a member of your workspace.');
      }
      if (member) await assertNotHiddenLogin(this.prisma, actor, actor.companyId, member.id);
    } else if (await this.prisma.user.findUnique({ where: { email } })) {
      throw new ConflictException('Email already in use');
    }

    const roleId = await this.resolveRoleId(dto.roleId);
    await this.assertRoleAssignable(actor, roleId);

    const shopId = this.resolveShopForActor(actor, dto.shopId);
    if (actor.tenantShopIds && actor.tenantShopIds.length > 0) {
      if (shopId && !actor.tenantShopIds.includes(shopId)) {
        throw new ForbiddenException('User must belong to your organisation');
      }
    }

    // An accepted invite creates a user, so it counts against the plan limit.
    const limitCompanyId = await this.subscriptions.resolveCompanyIdForUser(actor);
    if (limitCompanyId) {
      await this.subscriptions.assertUserLimit(limitCompanyId);
    }
    if (actor.companyId) await this.assertRoomForInvitation(actor.companyId, email);

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + this.inviteTtlMs());
    const send = await this.invitationMail(actor, dto, { token, roleId, shopId });

    const { sent, keptAt } = await this.prisma.$transaction(async (tx): Promise<{ sent: SentInvitation; keptAt?: Date }> => {
      const earlier = await holdSend(tx, save);
      if (earlier) return { sent: earlier };
      const { id, createdAt } = await tx.userInvitation.create({
        data: { email, name: dto.name?.trim(), roleId, shopId, tokenHash, invitedById: actor.id, expiresAt },
        select: { id: true, createdAt: true },
      });
      await markSending(tx, save);
      return { sent: { id, expiresAt }, keptAt: createdAt };
    });
    if (!keptAt) return sent;

    try {
      await send();
    } catch (error) {
      await this.takeInvitationBack(sent.id, save);
      const { retry, message } = describeMailFailure(error);
      // What a mail server says about itself is for the log; a reason the person can do something about is told.
      if (retry) this.logger.warn(`Invitation ${sent.id} was not sent: ${message}`);
      throw new BadRequestException({ code: 'MAIL_NOT_SENT', message: retry ? 'The invitation could not be sent by email. Try again later.' : message });
    }
    await this.replaceOlderInvitations(actor, email, sent, keptAt, save);

    await this.audit.logTenant(actor, {
      action: AuditAction.CREATE,
      entityType: 'USER_INVITATION',
      entityId: sent.id,
      newValues: { email, roleId, shopId, expiresAt },
    });
    return sent;
  }

  /** An invitation sent again to the same address takes no more room: it replaces the one before. */
  private async assertRoomForInvitation(companyId: string, email: string): Promise<void> {
    const open = await this.prisma.userInvitation.count({ where: { ...openIn(companyId), email: { not: email } } });
    if (open < MAX_OPEN_INVITATIONS) return;
    throw new ConflictException({
      code: 'TOO_MANY_INVITATIONS',
      message: `${MAX_OPEN_INVITATIONS} invitations are still open. Cancel the ones you no longer need, then invite again.`,
    });
  }

  /** The mail with the link, ready to go. A company that has switched this mail off is refused here, before anything is kept. */
  private async invitationMail(
    actor: RequestUser,
    { email, name }: InviteUserDto,
    { token, roleId, shopId }: { token: string; roleId: string; shopId: string | null },
  ): Promise<() => Promise<unknown>> {
    const [role, shop, company, inviter] = await Promise.all([
      this.prisma.role.findUniqueOrThrow({ where: { id: roleId } }),
      shopId ? this.prisma.shop.findUnique({ where: { id: shopId }, select: { shopName: true, companyId: true, company: { select: { companyName: true } } } }) : null,
      actor.companyId ? this.prisma.company.findUnique({ where: { id: actor.companyId }, select: { companyName: true } }) : null,
      this.prisma.user.findUnique({ where: { id: actor.id }, select: { name: true, email: true } }),
    ]);
    const companyName = shop?.company?.companyName ?? company?.companyName ?? 'SoftdigitIMS';
    const defaults = userInviteDefaults({
      inviteUrl: buildUserInviteAcceptUrl(this.config, token),
      companyName,
      inviteeEmail: email,
      inviteeName: name,
      inviterName: inviter?.name ?? inviter?.email ?? 'Admin',
      roleName: role.name,
      shopName: shop?.shopName,
      expiresHours: Math.round(this.inviteTtlMs() / (60 * 60 * 1000)),
    });

    if (await this.holdsOwnerGranted(actor.companyId, role)) {
      // Whoever has the link has the login. An Admin can add a copy address, change the text or set the mail server of
      // the workspace, so an invitation to see salaries goes out past all of that.
      return () => this.mail.sendPlatformMail({
        template: 'user_invite', sensitive: true, to: email, subject: defaults.subject, text: defaults.text, html: defaults.html,
        fromName: companyName, replyTo: inviter?.email, companyId: actor.companyId,
      });
    }

    const prepared = await this.emailNotifications.prepareTemplateForShop(
      shopId,
      'user_invite',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('User invitation emails are disabled in settings.');
    }
    const companyId = shop?.companyId ?? actor.companyId;
    if (!companyId) {
      throw new BadRequestException('Invitation is not linked to a company');
    }
    // A new workspace can invite before it connects a sender: the invitation then goes from
    // the platform's no-reply address, and a reply reaches the person who invited.
    return () => this.mail.sendTenantMailOrPlatform(companyId, {
      to: email,
      subject: prepared.subject,
      text: prepared.text,
      html: prepared.html,
      cc: prepared.cc,
      bcc: prepared.bcc,
      fromName: companyName,
      platformReplyTo: inviter?.email,
    }, { template: 'user_invite' });
  }

  private async takeInvitationBack(id: string, save: InvitationSave): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.userInvitation.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: new Date() } });
      await forgetSend(tx, save);
    });
  }

  /**
   * The mail has gone: only its link works from now on. Of two invitations sent at the same moment the newer one stays.
   * The mail cannot be called back, so the invitation counts as sent also when this is not kept.
   */
  private async replaceOlderInvitations(actor: RequestUser, email: string, sent: SentInvitation, keptAt: Date, save: InvitationSave): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.userInvitation.updateMany({
          where: {
            // The Owner's invitation to HR is only theirs to cancel.
            email, consumedAt: null, isHr: false, createdAt: { lt: keptAt },
            OR: [{ shop: { companyId: actor.companyId ?? NO_COMPANY } }, { shopId: null, invitedById: actor.id }],
          },
          data: { consumedAt: new Date() },
        });
        await markSent(tx, save, sent);
      });
    } catch (error) {
      this.logger.warn(`Invitation ${sent.id} went out, but older ones were not ended: ${(error as Error).message}`);
    }
  }

  async get(actor: RequestUser, id: string) {
    const found = await this.prisma.user.findFirst({
      where: { id, ...userListWhere(actor, { staff: 'include' }) },
      include: { role: true, ...this.withMembership(actor.companyId) },
      omit: USER_SECRET_FIELDS,
    });
    if (!found) throw new NotFoundException('User not found');
    const user = this.present(found);
    this.assertCanManageShop(actor, user.shopId);
    return user;
  }

  /** Only an Owner may change, deactivate or delete another Owner. */
  private assertCanManageTarget(actor: RequestUser, target: { role: { name: RoleName } }) {
    if (target.role.name === RoleName.OWNER && !this.isOwner(actor)) {
      throw new ForbiddenException('Only the organisation owner can change an Owner account');
    }
  }

  /**
   * Whether the account belongs to a company other than this one (any membership not
   * removed). Memberships span companies and RLS hides the others, so this reads with
   * system access.
   */
  private async belongsElsewhere(userId: string, companyId: string | null): Promise<boolean> {
    const others = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyMembership.count({
        where: {
          userId,
          status: { not: MembershipStatus.REMOVED },
          ...(companyId ? { companyId: { not: companyId } } : {}),
        },
      }),
    );
    return others > 0;
  }

  /**
   * Email and password belong to the person's account, which can span several companies,
   * and platform admin status follows the email. A company may set them only on an account
   * that is its alone, never move an account onto a reserved address, and only an
   * administrator may set them for an Owner or Admin (Owners: only an Owner, above).
   */
  private async assertCanChangeCredentials(
    actor: RequestUser,
    target: { id: string; email: string; role: { name: RoleName; permissions?: unknown } },
    dto: UpdateUserDto,
  ) {
    const changesEmail = !!dto.email && dto.email.toLowerCase().trim() !== target.email.toLowerCase().trim();
    if (!changesEmail && !dto.password) return;
    if (changesEmail) assertNotPlatformAdminEmail(dto.email, this.config);
    if (isPlatformAdminEmail(target.email, parsePlatformAdminEmailsFromConfig(this.config))) {
      throw new ForbiddenException('This account is reserved; its email and password cannot be changed here.');
    }
    if ((target.role.name === RoleName.OWNER || target.role.name === RoleName.ADMIN) && !this.isOrgAdmin(actor)) {
      throw new ForbiddenException('Only an administrator can change the email or password of an Owner or Admin');
    }
    await assertMayTouchLogin(this.prisma, actor, target.id);
    if (await this.belongsElsewhere(target.id, actor.companyId)) {
      throw new ForbiddenException(
        'This person also belongs to another company, so only they can change their email or password (Forgot password on the sign-in page).',
      );
    }
  }

  /** Refuses a change that would leave the company without an active Owner. */
  private async assertNotLastOwner(companyId: string | null, target: { id: string; role: { name: RoleName } }) {
    if (target.role.name !== RoleName.OWNER || !companyId) return;
    const others = await this.prisma.user.count({
      where: {
        id: { not: target.id },
        isActive: true,
        deletedAt: null,
        ...memberOf(companyId, { roles: [RoleName.OWNER] }),
      },
    });
    if (others === 0) {
      throw new BadRequestException('The organisation must keep at least one active Owner');
    }
  }

  /** Nobody shuts themselves out: they could not take it back. */
  private assertNotSelf(actor: RequestUser, target: { id: string }) {
    if (target.id === actor.id) throw new BadRequestException('You cannot disable your own account');
  }

  /**
   * Somebody is out of this company at once, and their place in the plan is free. It has an address of its own, which
   * works also after the plan has ended.
   */
  switchOff(actor: RequestUser, id: string) {
    return this.update(actor, id, { isActive: false });
  }

  /** `headers`: of the request, for the confirmation a phone app gives before it lets somebody in. */
  async update(actor: RequestUser, id: string, dto: UpdateUserDto, headers?: Record<string, unknown>) {
    const existing = await this.get(actor, id);
    if (dto.isActive === false) this.assertNotSelf(actor, existing);
    this.assertCanManageTarget(actor, existing);
    await this.assertCanChangeCredentials(actor, existing, dto);

    if (dto.shopId !== undefined) {
      this.assertCanManageShop(actor, dto.shopId);
      if (actor.tenantShopIds && actor.tenantShopIds.length > 0) {
        if (!dto.shopId || !actor.tenantShopIds.includes(dto.shopId)) {
          throw new ForbiddenException('User must belong to your organisation');
        }
      }
    }

    let resolvedRoleId: string | undefined;
    let newRole: RoleName | undefined;
    if (dto.roleId) {
      resolvedRoleId = await this.resolveRoleId(dto.roleId);
      // Saving a staff login with its own role again is no change; every other role is checked.
      const keepsStaff = existing.role.name === RoleName.STAFF && resolvedRoleId === existing.roleId;
      if (!keepsStaff) newRole = await this.assertRoleAssignable(actor, resolvedRoleId, existing.roleId);
    }
    const reopens = dto.isActive === true && !existing.isActive;
    if (reopens) await assertMayTouchLogin(this.prisma, actor, id);
    const changesRole = !!resolvedRoleId && resolvedRoleId !== existing.roleId;
    const changesEmail = !!dto.email && dto.email.toLowerCase().trim() !== existing.email.toLowerCase().trim();
    if (changesRole || changesEmail || dto.password || reopens) {
      await this.hrDoor?.assertMayAddWayIn(actor);
      await this.assertNotOwnOtherLogin(actor, id);
      assertStepUp(this.config, headers, actor);
    }
    if (changesRole || dto.isActive === false) {
      await this.assertNotLastOwner(actor.companyId, existing);
    }

    if (existing.role.name === RoleName.STAFF && !newRole && (dto.email || dto.password)) {
      throw new ForbiddenException('A staff login has no email or password to set. Give the person another role in the same change.');
    }
    // Without an email this person could never sign in on a new phone or reset a password.
    if (newRole && existing.role.name === RoleName.STAFF && !hasRealEmail(dto.email ?? existing.email)) {
      throw new BadRequestException('This person has no email yet. Set their email address in the same change.');
    }

    if (dto.email) {
      const exists = await this.prisma.user.findFirst({
        where: { email: dto.email.toLowerCase().trim(), id: { not: id } },
      });
      if (exists) throw new ConflictException('Email already in use');
    }

    const passwordHash = dto.password ? await bcrypt.hash(dto.password, this.bcryptRounds()) : undefined;
    const passwordChangedAt = dto.password ? new Date() : undefined;
    const account = await this.prisma.user.findUniqueOrThrow({ where: { id }, select: { isActive: true } });
    const lastUsedHere = await this.lastUsedHere(id, actor.companyId);
    // Re-enabling a switched-off account affects every company it belongs to: only when it is this company's alone.
    const reenableAccount =
      dto.isActive === true && !account.isActive && !(await this.belongsElsewhere(id, actor.companyId));

    const updated = await this.prisma.$transaction(async (tx) => {
      const touchesLogin = changesEmail || !!dto.password || reopens;
      if (actor.companyId && !this.isOwner(actor) && (changesRole || touchesLogin)) await this.assertMayChangeLogin(tx, actor, id, touchesLogin);
      const nextUser = await tx.user.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          email: dto.email ? dto.email.toLowerCase().trim() : undefined,
          passwordHash,
          passwordChangedAt,
          // Somebody else knows the password now, until the person proves the login again. A new address ends the proof too.
          loginProvenAt: changesEmail || dto.password ? null : undefined,
          // Role and shop are per company (the membership, below); without a company only the
          // account's own role can change.
          roleId: actor.companyId ? undefined : resolvedRoleId,
          // Deactivating is per company (the membership, below); reactivating also re-enables
          // an account switched off before memberships existed.
          isActive: actor.companyId ? (reenableAccount ? true : undefined) : dto.isActive,
          failedLoginCount: dto.password ? 0 : undefined,
          lockedUntil: dto.password ? null : undefined,
        },
        select: { id: true },
      });
      if (actor.companyId) {
        const membershipKey = { userId_companyId: { userId: id, companyId: actor.companyId } };
        // A staff login that gets another role becomes a paid user.
        if (newRole && existing.role.name === RoleName.STAFF) {
          await this.subscriptions.assertUserLimit(actor.companyId, tx, newRole);
          await endHrCodeSessions(tx, id);
          // Without an email, two-step was set up from the number alone: an Owner sets it up anew.
          if (newRole === RoleName.OWNER && !hasRealEmail(existing.email)) {
            await tx.user.update({ where: { id }, data: { mfaEnabled: false, mfaMethod: null, mfaEnrolledAt: null, mfaOwnSince: null, mfaSecretEncrypted: null } });
            await tx.userBackupCode.deleteMany({ where: { userId: id } });
          }
        }
        // Role and home shop are per company: write this company's membership.
        if (resolvedRoleId || dto.shopId !== undefined) {
          await tx.companyMembership.update({
            where: membershipKey,
            data: {
              roleId: resolvedRoleId, defaultShopId: dto.shopId === undefined ? undefined : dto.shopId,
              // The Owner's yes or no to salaries was for the old role, and only a staff login ends by itself. HR stays beside any role that can have it.
              ...(changesRole ? { seesPay: null, workEndedAt: null, sendsUntil: null, ...(newRole && NOT_FOR_HR.has(newRole) ? { isHr: false } : {}) } : {}),
            },
          });
        }
        if (dto.isActive === false) {
          // Paused by somebody and not by a last day, so taking that day back does not open it.
          await tx.companyMembership.update({ where: membershipKey, data: { status: MembershipStatus.SUSPENDED, workEndedAt: null, sendsUntil: null } });
          await endSessionsIn(tx, id, actor.companyId, lastUsedHere);
          await pickAgain(tx, actor.companyId, { approverId: id });
        } else if (dto.isActive === true) {
          const current = await tx.companyMembership.findUniqueOrThrow({ where: membershipKey, select: { status: true, role: { select: { name: true } } } });
          if (current.status !== MembershipStatus.ACTIVE) {
            // Coming back takes a seat again.
            await this.subscriptions.assertUserLimit(actor.companyId, tx, newRole ?? current.role.name);
            await tx.companyMembership.update({ where: membershipKey, data: { status: MembershipStatus.ACTIVE, removedAt: null } });
          }
        }
      }

      if (dto.password) {
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: passwordChangedAt ?? new Date() },
        });
        await tx.trustedMfaDevice.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: passwordChangedAt ?? new Date() },
        });
      }

      return this.present(await tx.user.findUniqueOrThrow({
        where: { id: nextUser.id },
        include: { role: true, ...this.withMembership(actor.companyId) },
        omit: USER_SECRET_FIELDS,
      }));
    });
    if (dto.password) {
      // Remembered phones (platform data, system access only): number sign-ins ask for the emailed code again.
      await TenantContext.runWithSystemAccess(() =>
        this.prisma.trustedAppDevice.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: passwordChangedAt ?? new Date() } }),
      );
      // Their step-up keys too, as after a reset by the person: each phone confirms with a code first.
      await TenantContext.runWithSystemAccess(() => this.prisma.stepUpDevice.deleteMany({ where: { userId: id } }));
    }

    if (updated.roleId !== existing.roleId || updated.isActive !== existing.isActive) {
      await this.invalidateWhatsAppAuthCache(id);
    }

    // Security emails once the change has committed (a failed send never fails the update).
    if (dto.password) void this.securityAlerts?.notify(id, 'password_changed');
    if (updated.email.toLowerCase() !== existing.email.toLowerCase()) {
      const extra = { oldEmail: existing.email, newEmail: updated.email };
      // The old address hears about it too, so a hijacked account cannot move away silently.
      void this.securityAlerts?.notify(id, 'email_changed', {}, { ...extra, to: existing.email });
      void this.securityAlerts?.notify(id, 'email_changed', {}, { ...extra, to: updated.email });
    }
    // Account emails about this company's membership (not sent when someone changes themself).
    if (actor.companyId) {
      if (dto.isActive === false && existing.isActive) {
        void this.accountEmails?.membershipChanged(id, actor.companyId, actor.id, { type: 'paused' });
      } else if (dto.isActive === true && !existing.isActive && updated.isActive) {
        void this.accountEmails?.membershipChanged(id, actor.companyId, actor.id, { type: 'restored' });
      }
      if (updated.roleId && updated.roleId !== existing.roleId && updated.isActive) {
        void this.accountEmails?.membershipChanged(id, actor.companyId, actor.id, { type: 'role', oldRoleId: existing.roleId ?? null, newRoleId: updated.roleId });
      }
    }

    await this.audit.log({
      userId: actor.id,
      companyId: assertCompanyId(actor),
      action: AuditAction.UPDATE,
      entityType: 'USER',
      entityId: existing.id,
      oldValues: {
        email: existing.email,
        roleId: existing.roleId,
        shopId: existing.shopId,
        isActive: existing.isActive,
      },
      newValues: {
        email: updated.email,
        roleId: updated.roleId,
        shopId: updated.shopId,
        isActive: updated.isActive,
        passwordChanged: !!dto.password,
      },
    });

    return updated;
  }

  async remove(actor: RequestUser, id: string) {
    const existing = await this.get(actor, id);
    this.assertNotSelf(actor, existing);
    this.assertCanManageTarget(actor, existing);
    await this.assertNotLastOwner(actor.companyId, existing);
    if (actor.tenantShopIds && actor.tenantShopIds.length > 0) {
      if (!existing.shopId || !actor.tenantShopIds.includes(existing.shopId)) {
        throw new ForbiddenException('User is outside your organisation');
      }
    }

    const companyId = assertCompanyId(actor);
    // Removal ends this company's membership and their sessions here. The account, its
    // sign-in and any other workspaces they belong to are not this company's to remove.
    const lastUsedHere = await this.lastUsedHere(id, companyId);
    await this.prisma.$transaction(async (tx) => {
      await tx.companyMembership.update({
        where: { userId_companyId: { userId: id, companyId } },
        data: { status: MembershipStatus.REMOVED, removedAt: new Date(), ...NO_HR_MARKS },
      });
      await endSessionsIn(tx, id, companyId, lastUsedHere);
      await pickAgain(tx, companyId, { approverId: id });
    });

    await this.invalidateWhatsAppAuthCache(id);

    await this.audit.log({
      userId: actor.id,
      companyId,
      action: AuditAction.UPDATE,
      entityType: 'USER',
      entityId: existing.id,
      oldValues: { membership: existing.isActive ? 'ACTIVE' : 'SUSPENDED' },
      newValues: { membership: 'REMOVED' },
    });
    void this.accountEmails?.membershipChanged(id, companyId, actor.id, { type: 'removed' });

    return { ok: true };
  }
}
