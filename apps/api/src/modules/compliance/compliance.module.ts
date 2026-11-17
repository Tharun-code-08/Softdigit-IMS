import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { ComplianceController } from './compliance.controller';
import { ComplianceService } from './compliance.service';

@Module({
  imports: [PrismaModule, TenantConfigModule],
  controllers: [ComplianceController],
  providers: [ComplianceService],
})
export class ComplianceModule {}
