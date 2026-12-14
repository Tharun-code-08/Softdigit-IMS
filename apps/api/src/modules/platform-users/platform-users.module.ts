import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { PlatformModule } from '../platform/platform.module';
import { SupportAccessModule } from '../support-access/support-access.module';
import { PlatformStepUpController } from './platform-step-up.controller';
import { PlatformSupportAccessService } from './platform-support-access.service';
import { PlatformUsersController } from './platform-users.controller';
import { PlatformUsersService } from './platform-users.service';

@Module({
  imports: [PrismaModule, AuthModule, PlatformModule, SupportAccessModule],
  controllers: [PlatformUsersController, PlatformStepUpController],
  providers: [PlatformUsersService, PlatformSupportAccessService],
})
export class PlatformUsersModule {}
