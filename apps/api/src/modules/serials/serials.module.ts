import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { SerialNumbersController } from './serial-numbers.controller';
import { SerialNumbersService } from './serial-numbers.service';

/** B3.7: serial numbers (module `serials`, off by default). */
@Module({
  imports: [PrismaModule, TenantConfigModule],
  controllers: [SerialNumbersController],
  providers: [SerialNumbersService],
  exports: [SerialNumbersService],
})
export class SerialsModule {}
