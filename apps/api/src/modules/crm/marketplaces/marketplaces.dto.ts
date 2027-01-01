import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';
import { MARKETPLACES } from './registry';

export class ConnectMarketplaceDto {
  @ApiProperty({ enum: MARKETPLACES.map((one) => one.key) }) @IsIn(MARKETPLACES.map((one) => one.key)) marketplace!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiPropertyOptional({ description: 'What we fetch with, by the names the list gives' }) @IsOptional() @IsObject() keys?: Record<string, unknown>;
}

export class MarketplaceKeysDto {
  @ApiProperty({ description: 'By the names the list gives' }) @IsObject() keys!: Record<string, unknown>;
}

export class PauseMarketplaceDto {
  @ApiProperty() @IsBoolean() active!: boolean;
}
