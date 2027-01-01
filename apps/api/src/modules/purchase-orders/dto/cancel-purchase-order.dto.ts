import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CancelPurchaseOrderDto {
  @ApiPropertyOptional({ description: 'Why it is cancelled, for the audit log', minLength: 3, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}

export class RequestPoCancelDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ConfirmPoCancelDto extends RequestPoCancelDto {
  @ApiProperty()
  @IsString()
  @MinLength(6)
  @MaxLength(6)
  otp!: string;
}
