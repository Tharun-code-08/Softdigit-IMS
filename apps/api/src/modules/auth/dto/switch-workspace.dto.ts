import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Length } from 'class-validator';

export class SwitchWorkspaceDto {
  @ApiProperty({ description: 'A company the signed-in person is an active member of' })
  @IsUUID()
  companyId!: string;
}

export class MobileSwitchWorkspaceDto extends SwitchWorkspaceDto {
  @ApiProperty()
  @IsString()
  @Length(20, 4096)
  refreshToken!: string;
}
