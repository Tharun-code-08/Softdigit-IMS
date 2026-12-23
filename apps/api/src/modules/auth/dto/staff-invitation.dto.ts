import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class StaffInvitationJoinDto {
  @ApiProperty({ description: "This session's refresh token; it is replaced by the one returned" })
  @IsString()
  @Length(20, 4096)
  refreshToken!: string;
}
