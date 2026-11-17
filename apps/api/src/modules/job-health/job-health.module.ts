import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { JobHealthController } from './job-health.controller';
import { JobHealthService } from './job-health.service';

@Module({
  imports: [AuditModule],
  controllers: [JobHealthController],
  providers: [JobHealthService],
})
export class JobHealthModule {}
