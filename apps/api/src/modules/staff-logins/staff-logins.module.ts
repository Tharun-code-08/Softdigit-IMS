import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { StaffLoginsController } from './staff-logins.controller';
import { StaffLoginsService } from './staff-logins.service';

@Module({
  imports: [AuthModule, BillingModule],
  controllers: [StaffLoginsController],
  providers: [StaffLoginsService],
})
export class StaffLoginsModule {}
