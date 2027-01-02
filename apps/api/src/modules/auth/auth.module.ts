import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { HrOfficeModule } from '@/common/auth/hr-office.module';
import { BillingModule } from '../billing/billing.module';
import { SubscriptionLifecycleModule } from '../subscription-lifecycle/subscription-lifecycle.module';
import { CacheModule } from '@/common/cache/cache.module';
import { LoginLockoutService } from '@/common/guards/login-rate-limit.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { WhatsAppAdapter } from '../agent-platform/channels/whatsapp/whatsapp.adapter';
import { InviteService } from './invite.service';
import { MfaService } from './mfa.service';
import { PasswordResetService } from './password-reset.service';
import { GoogleIdentityService } from './google-identity.service';
import { GoogleOnboardingService } from './google-onboarding.service';
import { GoogleOnboardingController } from './google-onboarding.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { OtpModule } from '@/common/otp/otp.module';
import { HrAccessController } from './hr-access.controller';
import { HrAccessService } from './hr-access.service';
import { StepUpController } from './step-up.controller';
import { StepUpService } from './step-up.service';
import { PlatformStepUpService } from './platform-step-up.service';
import { PhoneNumberController } from './phone-number.controller';
import { PhoneNumberService } from './phone-number.service';
import { PhoneSignInService } from './phone-sign-in.service';
import { StaffJoinService } from './staff-join.service';
import { DeviceTrustService } from './device-trust.service';
import { MobileSignupService } from './mobile-signup.service';
import { SecurityAlertsService } from './security-alerts.service';
import { AccountEmailsService } from './account-emails.service';
import { EmailChangeController } from './email-change.controller';
import { EmailChangeService } from './email-change.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { PhoneShareService } from './phone-share.service';
import { PlatformPhoneRequestsController } from './platform-phone-requests.controller';
import { AccountDeletionController, PlatformAccountDeletionsController, PublicAccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { RestoreKeyController } from './restore-key.controller';
import { RestoreKeyService } from './restore-key.service';

@Module({
  imports: [PassportModule, BillingModule, SubscriptionLifecycleModule, CacheModule, OtpModule, PlatformNotificationsModule, HrOfficeModule],
  controllers: [AuthController, GoogleOnboardingController, PhoneNumberController, StepUpController, HrAccessController, EmailChangeController, PlatformPhoneRequestsController, AccountDeletionController, PublicAccountDeletionController, PlatformAccountDeletionsController, RestoreKeyController],
  providers: [AuthService, InviteService, MfaService, PasswordResetService, JwtStrategy, LoginLockoutService, WhatsAppAdapter, GoogleIdentityService, GoogleOnboardingService, PhoneNumberService, PhoneSignInService, StaffJoinService, DeviceTrustService, MobileSignupService, StepUpService, HrAccessService, PlatformStepUpService, SecurityAlertsService, AccountEmailsService, EmailChangeService, PlatformAuditService, PhoneShareService, PlatformAdminGuard, AccountDeletionService, RestoreKeyService],
  exports: [AuthService, InviteService, MfaService, PasswordResetService, SecurityAlertsService, AccountEmailsService, PlatformStepUpService, StaffJoinService],
})
export class AuthModule {}
