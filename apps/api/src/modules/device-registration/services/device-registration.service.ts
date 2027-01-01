import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ClientCapability } from '@/common/auth/app-session';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { RegisterDeviceDto, UnregisterDeviceDto, UpdatePushTokenDto } from '../dto';
import { DeviceRegistration } from '@prisma/client';

/** `1.2.0+45`: the build number goes behind the version, unless the version already carries one. */
export function storedVersion(version?: string, build?: string): string | undefined {
  if (!version) return undefined;
  return build && !version.includes('+') ? `${version}+${build}` : version;
}

@Injectable()
export class DeviceRegistrationService {
  private readonly logger = new Logger(DeviceRegistrationService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Register or update a device. A phone registers also without a push token, so that its app version is known.
   * `capabilities`: what its build can handle, as every request of it says. Always written, so that an older build put
   * back on the phone is not taken for the newer one.
   */
  async registerDevice(
    userId: string,
    companyId: string,
    dto: RegisterDeviceDto,
    capabilities: readonly ClientCapability[] = [],
  ): Promise<DeviceRegistration> {
    const details = {
      // None sent (notifications refused, or not set up): a token already stored stays.
      pushToken: dto.pushToken || undefined,
      deviceName: dto.deviceName,
      appVersion: storedVersion(dto.appVersion, dto.buildNumber),
      osVersion: dto.osVersion,
      capabilities: [...capabilities],
      isActive: true,
      lastActiveAt: new Date(),
    };

    // One row for each person and device, but it is visible only inside its company, and this one may have been made
    // in another of the person's workspaces: it moves to the workspace the person is in now. One statement, so that
    // two registrations at the same moment (without the token, then with it) both get through.
    return TenantContext.runWithSystemAccess(() =>
      this.prisma.deviceRegistration.upsert({
        where: { userId_deviceId: { userId, deviceId: dto.deviceId } },
        create: { userId, companyId, deviceId: dto.deviceId, platform: dto.platform, ...details },
        update: { ...details, companyId },
      }),
    );
  }

  /**
   * Unregister a device
   */
  async unregisterDevice(
    userId: string,
    dto: UnregisterDeviceDto,
  ): Promise<void> {
    const device = await this.prisma.deviceRegistration.findFirst({
      where: {
        userId,
        deviceId: dto.deviceId,
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    await this.prisma.deviceRegistration.delete({
      where: { id: device.id },
    });
  }

  /**
   * Get all devices for a user
   */
  async getUserDevices(userId: string): Promise<DeviceRegistration[]> {
    return this.prisma.deviceRegistration.findMany({
      where: { userId },
      orderBy: { lastActiveAt: 'desc' },
    });
  }

  /**
   * Get active devices for a user
   */
  async getUserActiveDevices(userId: string): Promise<DeviceRegistration[]> {
    return this.prisma.deviceRegistration.findMany({
      where: {
        userId,
        isActive: true,
      },
      orderBy: { lastActiveAt: 'desc' },
    });
  }

  /**
   * Update push token for a device
   */
  async updatePushToken(
    userId: string,
    dto: UpdatePushTokenDto,
  ): Promise<DeviceRegistration> {
    const device = await this.prisma.deviceRegistration.findFirst({
      where: {
        userId,
        deviceId: dto.deviceId,
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    return this.prisma.deviceRegistration.update({
      where: { id: device.id },
      data: {
        pushToken: dto.pushToken,
        lastActiveAt: new Date(),
      },
    });
  }

  /**
   * Mark device as active
   */
  async markDeviceActive(userId: string, deviceId: string): Promise<DeviceRegistration> {
    const device = await this.prisma.deviceRegistration.findFirst({
      where: {
        userId,
        deviceId,
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    return this.prisma.deviceRegistration.update({
      where: { id: device.id },
      data: {
        isActive: true,
        lastActiveAt: new Date(),
      },
    });
  }

  /**
   * Deactivate a device
   */
  async deactivateDevice(userId: string, deviceId: string): Promise<DeviceRegistration> {
    const device = await this.prisma.deviceRegistration.findFirst({
      where: {
        userId,
        deviceId,
      },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    return this.prisma.deviceRegistration.update({
      where: { id: device.id },
      data: {
        isActive: false,
      },
    });
  }

  /**
   * Get all active push tokens for a company (for broadcasting)
   */
  async getCompanyPushTokens(companyId: string): Promise<Map<string, string[]>> {
    const devices = await this.prisma.deviceRegistration.findMany({
      where: {
        companyId,
        isActive: true,
        pushToken: { not: null },
      },
    });

    const tokensByPlatform = new Map<string, string[]>();

    for (const device of devices) {
      if (device.pushToken) {
        const platform = device.platform;
        if (!tokensByPlatform.has(platform)) {
          tokensByPlatform.set(platform, []);
        }
        tokensByPlatform.get(platform)!.push(device.pushToken);
      }
    }

    return tokensByPlatform;
  }

  /**
   * Clean up inactive devices (scheduled job)
   */
  async cleanupInactiveDevices(inactiveDaysThreshold: number = 90): Promise<{ deleted: number }> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - inactiveDaysThreshold);

    const result = await this.prisma.deviceRegistration.deleteMany({
      where: {
        isActive: false,
        lastActiveAt: { lt: cutoffDate },
      },
    });

    this.logger.log(`Deleted ${result.count} inactive devices`);
    return { deleted: result.count };
  }

  /**
   * Get device by ID
   */
  async getDevice(deviceId: string): Promise<DeviceRegistration | null> {
    return this.prisma.deviceRegistration.findFirst({
      where: { deviceId },
    });
  }
}
