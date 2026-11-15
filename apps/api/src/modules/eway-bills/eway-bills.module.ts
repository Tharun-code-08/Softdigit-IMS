import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { GspModule } from '../accounting/gsp/gsp.module';
import { AuditModule } from '../audit/audit.module';
import { EwayBillPortalService } from './eway-bill-portal.service';
import { EwayBillsController } from './eway-bills.controller';
import { EwayBillsService } from './eway-bills.service';

@Module({
  imports: [PrismaModule, AuditModule, GspModule],
  controllers: [EwayBillsController],
  providers: [EwayBillsService, EwayBillPortalService],
  exports: [EwayBillsService],
})
export class EwayBillsModule {}
