import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { DocumentSeriesModule } from '../document-series/document-series.module';
import { StockModule } from '../stock/stock.module';
import { ProductImageStorageService } from '../../common/upload/product-image-storage.service';
import { ProductsController } from './products.controller';
import { ProductCategoriesController } from './product-categories.controller';
import { ProductCategoriesService } from './product-categories.service';
import { GstHsnService } from './gst-hsn.service';
import { ProductsService } from './products.service';
import { ProductTaxService } from './product-tax.service';

@Module({
  imports: [StockModule, BillingModule, DocumentSeriesModule],
  controllers: [ProductsController, ProductCategoriesController],
  providers: [ProductsService, ProductTaxService, GstHsnService, ProductImageStorageService, ProductCategoriesService],
  exports: [ProductsService, ProductTaxService, ProductCategoriesService],
})
export class ProductsModule {}
