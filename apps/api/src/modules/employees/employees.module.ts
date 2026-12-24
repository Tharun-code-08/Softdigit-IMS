import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { BankYes } from '../hr-notice/bank-yes.service';
import { StockModule } from '../stock/stock.module';
import { DepartmentsService } from './departments.service';
import { EmployeeSecretsBackfillService } from './employee-secrets-backfill.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { HomeShopRepairService } from './home-shop-repair.service';
import { HrHistoryController } from './hr-history.controller';
import { HrHistoryService } from './hr-history.service';

@Module({
  imports: [HrOfficeModule, StockModule, WorkflowEngineModule],
  controllers: [EmployeesController, HrHistoryController],
  providers: [EmployeesService, BankYes, DepartmentsService, HrHistoryService, EmployeeSecretsBackfillService, HomeShopRepairService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
