import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ProductsModule } from '../products/products.module';
import { ProductAttributesController, ProductVariantsController } from './variants.controller';
import { VariantsService } from './variants.service';

/** B3.2: item variants. */
@Module({ imports: [PrismaModule, ProductsModule], controllers: [ProductAttributesController, ProductVariantsController], providers: [VariantsService], exports: [VariantsService] })
export class VariantsModule {}
