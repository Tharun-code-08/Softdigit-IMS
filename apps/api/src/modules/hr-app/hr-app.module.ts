import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { HrAppController } from './hr-app.controller';
import { HrAppService } from './hr-app.service';

/** What the HR phone app asks for about the signed-in person. */
@Module({
  imports: [AuthModule, StaffLoginsModule],
  controllers: [HrAppController],
  providers: [HrAppService],
})
export class HrAppModule {}
