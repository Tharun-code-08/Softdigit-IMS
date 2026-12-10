import { RolesGuard } from '../../common/guards/roles.guard';
import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ConfigureSenderSmtpDto, CreateEmailSenderDto, UpdateEmailSenderDto, VerifySenderOtpDto } from './dto/email-sender.dto';
import { ConnectOwnDomainDto } from './dto/email-sender.dto';
import { EmailSenderService } from './email-sender.service';
import { SenderDomainSesService } from './sender-domain-ses.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@ApiTags('settings')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('settings:read')
@Controller('settings/email-notifications/senders')
export class EmailSenderController {
  constructor(
    private readonly emailSenders: EmailSenderService,
    private readonly ownDomain: SenderDomainSesService,
  ) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.emailSenders.listSenders(user);
  }

  @RequirePermission('settings:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateEmailSenderDto) {
    return this.emailSenders.createSender(user, dto);
  }

  @RequirePermission('settings:write')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmailSenderDto,
  ) {
    return this.emailSenders.updateSender(user, id, dto);
  }

  @RequirePermission('settings:write')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.emailSenders.deleteSender(user, id);
  }

  @Get('domains/:domain/dkim')
  getDkim(@CurrentUser() user: RequestUser, @Param('domain') domain: string) {
    return this.emailSenders.getDomainDkim(user, decodeURIComponent(domain));
  }

  /** Sending from your own domain through SoftdigitIMS: the records to publish, and where the provider's check stands. */
  @Get('domains/:domain/ses')
  ownDomainStatus(@CurrentUser() user: RequestUser, @Param('domain') domain: string) {
    return this.ownDomain.status(user, decodeURIComponent(domain));
  }

  @RequirePermission('settings:write')
  @Post('own-domain')
  connectOwnDomain(@CurrentUser() user: RequestUser, @Body() dto: ConnectOwnDomainDto) {
    return this.ownDomain.connect(user, dto.domain);
  }

  @RequirePermission('settings:write')
  @Post('domains/:domain/ses/check')
  checkOwnDomain(@CurrentUser() user: RequestUser, @Param('domain') domain: string) {
    return this.ownDomain.check(user, decodeURIComponent(domain));
  }

  /** Starts a domain over with the provider, for one whose records were never found. */
  @RequirePermission('settings:write')
  @Post('domains/:domain/ses/restart')
  restartOwnDomain(@CurrentUser() user: RequestUser, @Param('domain') domain: string) {
    return this.ownDomain.restart(user, decodeURIComponent(domain));
  }

  @RequirePermission('settings:write')
  @Delete('domains/:domain/ses')
  disconnectOwnDomain(@CurrentUser() user: RequestUser, @Param('domain') domain: string) {
    return this.ownDomain.disconnect(user, decodeURIComponent(domain));
  }

  @RequirePermission('settings:write')
  @Post('domains/:domain/validate')
  validateDomain(@CurrentUser() user: RequestUser, @Param('domain') domain: string) {
    return this.emailSenders.validateDomain(user, decodeURIComponent(domain));
  }

  @RequirePermission('settings:write')
  @Post(':id/send-verification')
  sendVerification(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.emailSenders.sendVerificationOtp(user, id);
  }

  @RequirePermission('settings:write')
  @Post(':id/verify-otp')
  verifyOtp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: VerifySenderOtpDto,
  ) {
    return this.emailSenders.verifySenderOtp(user, id, dto.otpCode);
  }

  @RequirePermission('settings:write')
  @Put(':id/smtp')
  configureSmtp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ConfigureSenderSmtpDto,
  ) {
    return this.emailSenders.configureSenderSmtp(user, id, dto);
  }

  @RequirePermission('settings:write')
  @Post(':id/smtp/test')
  testSmtp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ConfigureSenderSmtpDto,
  ) {
    return this.emailSenders.testSenderSmtp(user, id, dto);
  }

  @RequirePermission('settings:write')
  @Post(':id/smtp/verify-saved')
  verifySavedSmtp(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.emailSenders.testSenderSmtp(user, id);
  }
}
