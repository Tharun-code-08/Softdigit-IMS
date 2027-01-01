import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SiteChatDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty() @IsBoolean() active!: boolean;
  @ApiProperty({ description: 'Six hex digits with a #' }) @Matches(/^#[0-9a-fA-F]{6}$/) colour!: string;
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(300) greeting!: string;
  @ApiProperty({ description: 'What a visitor ticks before the first message' }) @Transform(trimmed) @IsString() @MinLength(10) @MaxLength(500) consent!: string;
  @ApiProperty({ description: 'The web addresses it works on' }) @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(200, { each: true }) origins!: string[];
}

/** What a visitor sends first. Words that do not fit are answered with a sentence, not with an error. */
export class StartChatDto {
  @ApiProperty() @IsString() @MaxLength(200) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) email?: string;
  @ApiProperty() @IsString() @MaxLength(4000) text!: string;
  /** "yes" when it was ticked. A word, so that nothing can be read as a yes that was none. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) consent?: string;
  /** A field people do not see. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) website?: string;
  /** The answer of the check that a person is there. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) check?: string;
}

export class VisitorMessageDto {
  @ApiProperty() @IsString() @MaxLength(4000) text!: string;
  @ApiProperty({ description: 'Made by the page: the same message twice is kept once' }) @IsUUID() id!: string;
}
