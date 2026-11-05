import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsPositive } from 'class-validator';

/** One partial shipment of a sales order line; the rest stays on backorder. */
export class FulfillSalesOrderItemDto {
  @ApiProperty({ example: 5, description: 'Quantity to ship now; at most what remains on the line' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  quantity!: number;
}
