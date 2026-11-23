import { Module } from '@nestjs/common';
import { CrmGroupsController } from './crm-groups.controller';
import { CrmGroupsService } from './crm-groups.service';

/** B2.2: customer groups, territories and sales persons (module key `crm-groups`, off by default). */
@Module({
  controllers: [CrmGroupsController],
  providers: [CrmGroupsService],
  exports: [CrmGroupsService],
})
export class CrmGroupsModule {}
