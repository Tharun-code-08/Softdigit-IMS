import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { EmployeeSecretsBackfillService } from './employee-secrets-backfill.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  imports: [StockModule],
  controllers: [EmployeesController],
  providers: [EmployeesService, EmployeeSecretsBackfillService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
