import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { BusinessMailModule } from '../business-mail/business-mail.module';
import { DocumentEmailModule } from '../document-email/document-email.module';
import { EmailActivityController } from './email-activity.controller';
import { EmailActivityService } from './email-activity.service';

/** The Email Activity page's API: the workspace's mail log, retry and blocked addresses. */
@Module({
  imports: [PrismaModule, BusinessMailModule, DocumentEmailModule],
  controllers: [EmailActivityController],
  providers: [EmailActivityService],
})
export class EmailActivityModule {}
