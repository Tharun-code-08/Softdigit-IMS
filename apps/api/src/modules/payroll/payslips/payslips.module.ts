import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../../common/auth/hr-office.module';
import { BrandingModule } from '../../../common/branding/branding.module';
import { StorageModule } from '../../../common/storage/storage.module';
import { WorkflowEngineModule } from '../../../common/workflow-engine/workflow-engine.module';
import { AttendanceModule } from '../../attendance/attendance.module';
import { MyPayslipsController } from './my-payslips.controller';
import { MyPayslipsService } from './my-payslips.service';
import { PAYSLIP_FILES_QUEUE, PayslipFilesProcessor, PayslipFilesQueue } from './payslip-files.jobs';
import { PayslipFilesService } from './payslip-files.service';
import { PayslipsController } from './payslips.controller';
import { PayslipsService } from './payslips.service';

/** Payslips of the new payroll: giving them out, their PDFs, downloads and emails, and what the HR app shows of them. */
@Module({
  imports: [HrOfficeModule, WorkflowEngineModule, StorageModule, BrandingModule, AttendanceModule, BullModule.registerQueue({ name: PAYSLIP_FILES_QUEUE })],
  controllers: [PayslipsController, MyPayslipsController],
  providers: [PayslipsService, PayslipFilesService, PayslipFilesQueue, PayslipFilesProcessor, MyPayslipsService],
  exports: [PayslipFilesQueue],
})
export class PayslipsModule {}
