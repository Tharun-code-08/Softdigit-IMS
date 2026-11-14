import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StoreClosingController } from './store-closing.controller';
import { StoreClosingService } from './store-closing.service';

@Module({ imports: [PrismaModule, AuditModule, AccountingPostingModule], controllers: [StoreClosingController], providers: [StoreClosingService], exports: [StoreClosingService] })
export class StoreClosingModule {}
