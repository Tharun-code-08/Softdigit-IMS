import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsNumber, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

/** One item of a branch's canteen menu. */
export class PosMenuItemDto {
  @ApiProperty({ description: 'Its own id within the menu' }) @IsString() @Length(1, 64) id!: string;
  @ApiProperty({ example: 'Tea' }) @IsString() @MaxLength(80) @Matches(/\S/, { message: 'Enter the item name' }) name!: string;
  @ApiProperty({ example: '140 ml', description: 'Blank when it has none' }) @IsString() @MaxLength(30) portion!: string;
  @ApiProperty({ example: 7.07 }) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1_000_000) price!: number;
}

export class SavePosMenuDto {
  @ApiProperty({ type: [PosMenuItemDto], description: 'The whole menu, in order; may be empty' })
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique((item: PosMenuItemDto | null) => item?.id, { message: 'A menu item is listed twice' })
  @ValidateNested({ each: true })
  @Type(() => PosMenuItemDto)
  items!: PosMenuItemDto[];

  @ApiProperty({ description: 'The version this change was made on; 0 when the branch has no menu yet' }) @IsInt() @Min(0) expectedVersion!: number;
}
