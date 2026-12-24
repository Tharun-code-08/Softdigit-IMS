import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class HrInvitationDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ nullable: true, type: String, description: "The person's own staff record, or null when they have none. Never left out: nobody in HR changes their own pay" })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  employeeId!: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: "The person's home shop; left out, the Owner's. HR works for every shop" })
  @IsOptional()
  @IsUUID()
  shopId?: string;
}
