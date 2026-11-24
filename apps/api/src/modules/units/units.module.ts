import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ProductUnitsController, UomsController } from './units.controller';
import { UnitsService } from './units.service';

/** B3.1: units of measure. */
@Module({ imports: [PrismaModule], controllers: [UomsController, ProductUnitsController], providers: [UnitsService], exports: [UnitsService] })
export class UnitsModule {}
