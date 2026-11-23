import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RoleName } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsUUID, ValidateNested } from 'class-validator';

/** The roles a person may hold in a granted shop: the shop-scoped ones, which can only narrow (B6.1a-2). */
export const SHOP_ROLES = [RoleName.SALES, RoleName.WAREHOUSE_STAFF, RoleName.VIEWER, RoleName.EMPLOYEE, RoleName.SHOP_USER] as const;

export class ShopGrantDto {
  @ApiProperty({ description: 'A shop of the company, other than the person’s home shop' })
  @IsUUID()
  shopId!: string;

  @ApiPropertyOptional({ enum: SHOP_ROLES, nullable: true, description: 'Narrows the person’s role in this shop; empty keeps their company role' })
  @IsOptional()
  @IsIn([...SHOP_ROLES, null])
  role?: (typeof SHOP_ROLES)[number] | null;
}

/** B6.1b: the shops a shop-scoped person may act in besides their home shop, replacing what was there. */
export class SetShopAccessDto {
  @ApiProperty({ type: [ShopGrantDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ShopGrantDto)
  grants!: ShopGrantDto[];
}
