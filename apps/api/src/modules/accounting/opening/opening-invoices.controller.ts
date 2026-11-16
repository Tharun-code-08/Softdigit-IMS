import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { MAX_OPENING_ROWS, OPENING_KINDS, type OpeningKind } from './opening-invoices';
import { OpeningInvoicesService } from './opening-invoices.service';

/** Spreadsheet cells may arrive as numbers; the rows are checked as text, each problem reported on its row. */
const asText = ({ value }: { value: unknown }) => (value === null || value === undefined ? undefined : String(value));

export class OpeningRowDto {
  @ApiPropertyOptional({ example: '001', description: 'Shop number or name; may be left out when the company has one shop' })
  @IsOptional()
  @Transform(asText)
  @IsString()
  @MaxLength(200)
  shop?: string;

  @ApiProperty({ example: 'C-0042', description: 'Customer code (invoices) or supplier code (bills)' })
  @Transform(asText)
  @IsString()
  @MaxLength(200)
  party!: string;

  @ApiProperty({ example: 'TALLY/24-25/0912', description: 'Its number in the previous system' })
  @Transform(asText)
  @IsString()
  @MaxLength(200)
  number!: string;

  @ApiProperty({ example: '2026-09-12', description: 'YYYY-MM-DD or DD-MM-YYYY; before the books start' })
  @Transform(asText)
  @IsString()
  @MaxLength(40)
  date!: string;

  @ApiPropertyOptional({ example: '2026-10-12' })
  @IsOptional()
  @Transform(asText)
  @IsString()
  @MaxLength(40)
  dueDate?: string;

  @ApiProperty({ example: '12500.00', description: 'What is still owed on it, in the base currency' })
  @Transform(asText)
  @IsString()
  @MaxLength(40)
  amount!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(asText)
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class OpeningUploadDto {
  @ApiProperty({ enum: OPENING_KINDS, description: 'Customer invoices or supplier bills' })
  @IsIn(OPENING_KINDS)
  kind!: OpeningKind;

  @ApiProperty({ type: [OpeningRowDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_OPENING_ROWS)
  @ValidateNested({ each: true })
  @Type(() => OpeningRowDto)
  rows!: OpeningRowDto[];
}

export class OpeningListQueryDto {
  @ApiProperty({ enum: OPENING_KINDS })
  @IsIn(OPENING_KINDS)
  kind!: OpeningKind;
}

/**
 * Opening invoices and bills from a previous system. Listing needs
 * accounting:read, checking a file accounting:post, and taking it on
 * accounting:close (it posts against Temporary Opening straight away).
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/opening-invoices')
export class AccountingOpeningInvoicesController {
  constructor(private readonly opening: OpeningInvoicesService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Opening invoices or bills taken on so far, with what is still open on each' })
  list(@CurrentUser() user: RequestUser, @Query() query: OpeningListQueryDto) {
    return this.opening.list(requireCompanyId(user), query.kind);
  }

  @RequirePermission('accounting:post')
  @Post('preview')
  @ApiOperation({ summary: 'Check an upload of opening invoices or bills row by row; nothing is written' })
  preview(@CurrentUser() user: RequestUser, @Body() dto: OpeningUploadDto) {
    return this.opening.preview(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Post()
  @ApiOperation({ summary: 'Take on the opening invoices or bills, each posted against Temporary Opening on the books start date' })
  import(@CurrentUser() user: RequestUser, @Body() dto: OpeningUploadDto) {
    return this.opening.import(user, requireCompanyId(user), dto);
  }
}
