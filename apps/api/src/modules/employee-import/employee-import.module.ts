import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { StockModule } from '../stock/stock.module';
import { EmployeeImportController } from './employee-import.controller';
import { EmployeeImportService } from './employee-import.service';

/** New employees from an Excel file. */
@Module({
  imports: [HrOfficeModule, StockModule, WorkflowEngineModule],
  controllers: [EmployeeImportController],
  providers: [EmployeeImportService],
})
export class EmployeeImportModule {}
