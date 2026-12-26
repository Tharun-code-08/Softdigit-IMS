import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HidePayDto, HidePayResult, PayInBooksDto } from './dto/hide-pay.dto';
import { HiddenPayService } from './hidden-pay.service';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@OneNameInUsage('PayrollController')
@Controller('employees/:id/pay-hidden')
export class HiddenPayController {
  constructor(private readonly hiddenPay: HiddenPayService) {}

  @RequirePermission('payroll:manage')
  @Get()
  @ApiOperation({ summary: 'Whether an entry in the books holds the pay of this person, before it is hidden. For the Owner alone' })
  @ApiOkResponse({ type: PayInBooksDto })
  inBooks(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<PayInBooksDto> {
    return this.hiddenPay.inBooks(user, id);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Put()
  @ApiOperation({ summary: "Hide somebody's pay from everybody but the Owner, or show it again. For the Owner alone" })
  @ApiOkResponse({ type: HidePayResult })
  set(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: HidePayDto): Promise<HidePayResult> {
    return this.hiddenPay.set(user, id, dto);
  }
}
