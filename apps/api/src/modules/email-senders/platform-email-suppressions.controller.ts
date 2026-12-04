import { Controller, Delete, Get, HttpCode, NotFoundException, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { normaliseAddress } from '../../common/mail/email-suppression';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';

/**
 * Platform admin: the addresses that get no platform mail but security mail, because they
 * bounced or reported spam (email plan slice 7), and taking one off the list once the person
 * says the mailbox works again.
 */
@ApiTags('platform')
@Controller('platform/email-suppressions')
@UseGuards(PlatformAdminGuard)
export class PlatformEmailSuppressionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Suppressed addresses, newest first (optionally filtered by part of the address)' })
  list(@Query('q') q?: string) {
    const search = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 100) : '';
    return TenantContext.runWithSystemAccess(() =>
      this.prisma.emailSuppression.findMany({
        where: search ? { email: { contains: search } } : undefined,
        orderBy: { updatedAt: 'desc' },
        take: 200,
      }),
    );
  }

  @Delete(':email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take an address off the suppression list' })
  async remove(@Param('email') email: string) {
    const result = await TenantContext.runWithSystemAccess(() =>
      this.prisma.emailSuppression.deleteMany({ where: { email: normaliseAddress(email) } }),
    );
    if (result.count === 0) throw new NotFoundException('That address is not on the list.');
    return { ok: true };
  }
}
