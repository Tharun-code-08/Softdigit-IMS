import { Body, Controller, Get, HttpCode, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { OnboardingStage } from '@prisma/client';
import type { Request } from 'express';
import { isPhoneAppRequest } from '../../common/context/phone-app-request';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AllowDuringOnboarding } from '../../common/decorators/onboarding-stage.decorator';
import { isNativeBearerRequest, NativeOrCsrfGuard } from '../../common/guards/csrf.guard';
import type { RequestUser } from '../../common/types/request-user';
import { VerifyPaymentDto } from '../billing/dto/billing.dto';
import { CouponQuoteDto } from '../coupons/dto/coupon.dto';
import { TrialGoogleDto, TrialStartDto, TrialVerifiedPhoneDto, TrialVerifyDto, WelcomeCheckoutDto, WelcomeProfileDto, WelcomeQuoteDto } from './dto/welcome.dto';
import { WelcomeService } from './welcome.service';

const WELCOME_STAGES = [OnboardingStage.PROFILE, OnboardingStage.PLAN];

/**
 * First run after Google sign-up: "about you", then the plan. Each route is opened to the
 * PROFILE and PLAN stages on purpose (OnboardingAccessGuard denies everything else).
 */
@ApiTags('welcome')
@ApiBearerAuth()
@Controller('welcome')
export class WelcomeController {
  constructor(private readonly welcome: WelcomeService, private readonly config: ConfigService) {}

  private ctx(req: Request) { return { ip: req.ip, userAgent: req.headers['user-agent'] ?? null }; }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Put('profile') @UseGuards(NativeOrCsrfGuard)
  @ApiOperation({ summary: 'Save the optional "about you" answers (or skip) and go to the plan step' })
  saveProfile(@CurrentUser() user: RequestUser, @Body() dto: WelcomeProfileDto) { return this.welcome.saveProfile(user, dto); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Get('plan')
  @ApiOperation({ summary: 'Plan step: trial availability and eligibility, preselected plan, checkout to resume' })
  snapshot(@CurrentUser() user: RequestUser) { return this.welcome.snapshot(user); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('trial/start') @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Free trial: captcha and eligibility, then a code to the mobile number' })
  startTrial(@CurrentUser() user: RequestUser, @Body() dto: TrialStartDto, @Req() req: Request) {
    // The phone app cannot show the browser captcha (also after a Google sign-up). The signed-in token and the limits
    // on codes (wait, per person, per number, per network, per day) are what guard the text message; browsers keep the
    // captcha.
    const fromPhoneApp = isPhoneAppRequest() && this.nativeBearer(req);
    return this.welcome.startTrial(user, dto, fromPhoneApp ? { withoutCaptchaFrom: req.ip ?? 'unknown' } : {});
  }

  private nativeBearer(req: Request) { return isNativeBearerRequest(req, this.config.get<string>('REFRESH_COOKIE_NAME', 'session_id')); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('trial/verify') @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Free trial: verify the code, create the workspace and start the trial' })
  verifyTrial(@CurrentUser() user: RequestUser, @Body() dto: TrialVerifyDto, @Req() req: Request) { return this.welcome.verifyTrial(user, dto, this.ctx(req)); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('trial/verified-phone') @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Free trial with the number the account already verified (no second code): one trial per number' })
  verifiedPhoneTrial(@CurrentUser() user: RequestUser, @Body() dto: TrialVerifiedPhoneDto, @Req() req: Request) {
    return this.welcome.verifiedPhoneTrial(user, dto, this.ctx(req));
  }
  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('trial/google') @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Free trial without SMS: the linked Google account is the proof (one trial per Google account)' })
  googleTrial(@CurrentUser() user: RequestUser, @Body() dto: TrialGoogleDto, @Req() req: Request) {
    // The phone app cannot show the browser captcha. It sends no SMS here and is bounded by one
    // trial per Google account, so a native bearer request skips it; browsers keep it.
    return this.welcome.googleTrial(user, dto, this.ctx(req), { skipCaptcha: this.nativeBearer(req) });
  }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('checkout') @UseGuards(NativeOrCsrfGuard)
  @ApiOperation({ summary: 'Pro or Plus: suspended workspace, consent and a Razorpay order (resumed if open)' })
  checkout(@CurrentUser() user: RequestUser, @Body() dto: WelcomeCheckoutDto, @Req() req: Request) { return this.welcome.checkout(user, dto, this.ctx(req)); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('quote') @UseGuards(NativeOrCsrfGuard)
  @HttpCode(200)
  @Throttle({ auth: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'What the sign-up checkout will cost: price, coupon, GST and total' })
  quote(@CurrentUser() user: RequestUser, @Body() dto: WelcomeQuoteDto) { return this.welcome.quote(user, dto); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('coupon-quote') @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Check a coupon code on the plan step and show the discounted price' })
  couponQuote(@CurrentUser() user: RequestUser, @Body() dto: CouponQuoteDto) { return this.welcome.couponQuote(user, dto); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('payment/verify') @UseGuards(NativeOrCsrfGuard)
  @ApiOperation({ summary: 'Verify the Razorpay payment server-side; idempotent with the webhook' })
  verifyPayment(@CurrentUser() user: RequestUser, @Body() dto: VerifyPaymentDto) { return this.welcome.verifyPayment(user, dto.razorpay_order_id, dto.razorpay_payment_id, dto.razorpay_signature); }

  @AllowDuringOnboarding(...WELCOME_STAGES)
  @Post('checkout/cancel') @UseGuards(NativeOrCsrfGuard)
  @ApiOperation({ summary: 'Drop an unpaid checkout to choose a different plan' })
  cancelCheckout(@CurrentUser() user: RequestUser) { return this.welcome.cancelCheckout(user); }
}
