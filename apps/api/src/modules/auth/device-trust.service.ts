import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

/** How long a remembered phone stays remembered after its last use. */
export const TRUSTED_APP_DEVICE_TTL_MS = 180 * 24 * 3600_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * Phones the account remembers (mobile roadmap A5). After a full sign-in in the phone app the
 * phone gets a device token (only its hash is stored, bound to the app's device id). A number
 * sign-in from a phone without a valid token for that account needs a code sent to the
 * account's email first.
 */
@Injectable()
export class DeviceTrustService {
  constructor(private readonly prisma: PrismaService) {}

  private async find(userId: string, deviceId: string, token: string | null | undefined) {
    if (!token || typeof token !== 'string' || token.length > 200) return null;
    const row = await TenantContext.runWithSystemAccess(() => this.prisma.trustedAppDevice.findUnique({ where: { tokenHash: sha256(token) } }));
    if (!row || row.userId !== userId || row.deviceId !== deviceId || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return null;
    return row;
  }

  /** Whether this phone is remembered for this account; a use keeps it remembered longer. */
  async isTrusted(userId: string, deviceId: string | null | undefined, token: string | null | undefined): Promise<boolean> {
    if (!deviceId) return false;
    const row = await this.find(userId, deviceId, token);
    if (!row) return false;
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.trustedAppDevice.update({ where: { id: row.id }, data: { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + TRUSTED_APP_DEVICE_TTL_MS) } }),
    );
    return true;
  }

  /**
   * Remembers this phone after a full sign-in and returns its token: the one it already has
   * when that is still valid, otherwise a new one (one remembered entry per phone and account).
   */
  async remember(userId: string, deviceId: string, deviceName: string | null | undefined, presented: string | null | undefined): Promise<string> {
    if (presented && (await this.isTrusted(userId, deviceId, presented))) return presented;
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction([
        this.prisma.trustedAppDevice.updateMany({ where: { userId, deviceId, revokedAt: null }, data: { revokedAt: now } }),
        this.prisma.trustedAppDevice.create({ data: {
          userId, deviceId, deviceName: deviceName ?? null, tokenHash: sha256(token), lastUsedAt: now, expiresAt: new Date(now.getTime() + TRUSTED_APP_DEVICE_TTL_MS),
        } }),
      ]),
    );
    return token;
  }
}
