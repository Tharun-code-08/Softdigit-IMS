import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipEnvelope } from '../../common/decorators/skip-envelope.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Response } from 'express';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { createReadStream } from 'fs';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantStorageService } from '../../common/observability/tenant-storage.service';
import { assertShopScope, requireCompanyId } from '../../common/utils/shop-scope';
import type { RequestUser } from '../../common/types/request-user';

@ApiTags('export')
@ApiBearerAuth()
@Controller('export')
export class ExportController {
  constructor(
    @InjectQueue('exports') private readonly exportsQueue: Queue,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly accounting: TenantStorageService,
  ) {}

  private async authorizeOrder(user: RequestUser, id: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new NotFoundException('Export not found');
    const order = await this.prisma.purchaseOrderHeader.findFirst({ where: { id, shop: { companyId: requireCompanyId(user) } }, select: { shopId: true } });
    if (!order) throw new NotFoundException('Export not found');
    assertShopScope(user, order.shopId);
  }

  @RequirePermission('purchase_order:read')
  @Get('status/:jobId')
  async status(@CurrentUser() user: RequestUser, @Param('jobId') jobId: string) {
    const job = await this.exportsQueue.getJob(jobId);
    if (!job || job.data?.type !== 'po-pdf') throw new NotFoundException('Job not found');
    await this.authorizeOrder(user, String(job.data.purchaseOrderId ?? ''));
    const state = await job.getState();
    const result = job.returnvalue as { downloadUrl?: string; fileName?: string } | undefined;
    return { status: state, downloadUrl: result?.downloadUrl, fileName: result?.fileName };
  }

  @RequirePermission('purchase_order:read')
  @SkipEnvelope()
  @Get('files/:purchaseOrderId/:fileName')
  async file(@CurrentUser() user: RequestUser, @Param('purchaseOrderId', ParseUUIDPipe) purchaseOrderId: string, @Param('fileName') fileName: string, @Res() res: Response) {
    await this.authorizeOrder(user, purchaseOrderId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/i.test(fileName)) throw new NotFoundException('File not found');
    const companyId = requireCompanyId(user);
    const dir = this.config.get<string>('EXPORT_STORAGE_DIR', './storage/exports');
    const key = `tenant-${companyId}/purchase-orders/${purchaseOrderId}/${fileName}`;
    await this.accounting.assertReadable(companyId, TenantStorageService.localKind('exports', dir), key);
    const full = path.join(dir, key);
    try { await fs.access(full); } catch { throw new NotFoundException('File not found'); }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return createReadStream(full).pipe(res);
  }

  @RequirePermission('purchase_order:read')
  @Get('files/:fileName')
  legacyFile() {
    // Old shared filenames lack trustworthy tenant/store provenance and may have
    // collided between tenants. Preserve the files; require a scoped regeneration.
    throw new NotFoundException('Regenerate this legacy export to obtain a tenant-scoped download');
  }
}
