import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { StockModule } from '../stock/stock.module';
import { EmployeeSecretsBackfillService } from './employee-secrets-backfill.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { HomeShopRepairService } from './home-shop-repair.service';
import { HrHistoryController } from './hr-history.controller';
import { HrHistoryService } from './hr-history.service';

@Module({
  imports: [HrOfficeModule, StockModule],
  controllers: [EmployeesController, HrHistoryController],
  providers: [EmployeesService, HrHistoryService, EmployeeSecretsBackfillService, HomeShopRepairService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
