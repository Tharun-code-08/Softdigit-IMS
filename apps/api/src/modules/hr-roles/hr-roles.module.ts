import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { HrInvitationsService } from './hr-invitations.service';
import { HrRolesController } from './hr-roles.controller';
import { HrRolesService } from './hr-roles.service';

@Module({ imports: [HrOfficeModule], controllers: [HrRolesController], providers: [HrRolesService, HrInvitationsService] })
export class HrRolesModule {}
