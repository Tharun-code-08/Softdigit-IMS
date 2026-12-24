import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrJobController } from './hr-job.controller';
import { HrJobService } from './hr-job.service';
import { JOB_UPKEEP_QUEUE, JobUpkeepProcessor, JobUpkeepScheduler } from './job-upkeep.jobs';
import { JobUpkeepService } from './job-upkeep.service';

/** The job of each employee by date, their joining day and their last day, and the login of somebody who leaves. */
@Module({
  imports: [HrOfficeModule, WorkflowEngineModule, BullModule.registerQueue({ name: JOB_UPKEEP_QUEUE })],
  controllers: [HrJobController],
  providers: [HrJobService, JobUpkeepService, JobUpkeepScheduler, JobUpkeepProcessor],
})
export class HrJobModule {}
