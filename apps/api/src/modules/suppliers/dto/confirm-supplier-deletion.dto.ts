import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** The signed token from the admin's deletion email. Sent in the body, never the URL. */
export class ConfirmSupplierDeletionDto {
  @ApiProperty({ description: 'Signed confirmation token from the admin email link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token!: string;
}
