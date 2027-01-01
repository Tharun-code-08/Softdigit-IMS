import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Users who have not finished onboarding (for example an owner who still has
 * to set up two-step verification) may only reach the routes below. Opening
 * another route to them is a security decision: add it here on purpose.
 */
const OPEN_DURING_ONBOARDING = [
  "modules/auth/auth.controller.ts @Post('mobile/logout')",
  "modules/auth/auth.controller.ts @Post('logout')",
  "modules/auth/auth.controller.ts @Get('me')",
  "modules/auth/auth.controller.ts @Get('mfa/status')",
  "modules/auth/auth.controller.ts @Post('mfa/settings/enroll/start')",
  "modules/auth/auth.controller.ts @Post('mfa/settings/enroll/verify')",
  // Two-step by mobile code: the number, its code, and a resend (on WhatsApp too).
  "modules/auth/auth.controller.ts @Post('mfa/settings/phone/start')",
  "modules/auth/auth.controller.ts @Post('mfa/settings/phone/resend')",
  "modules/auth/auth.controller.ts @Post('mfa/settings/phone/verify')",
  // Joining a workspace by invitation, before having one of your own.
  "modules/auth/auth.controller.ts @Post('invite/join')",
  // The same from the phone app (mobile roadmap A9).
  "modules/auth/auth.controller.ts @Post('mobile/invite/join')",
  // Leaving: a person may ask for their account to be deleted before they finish setting up.
  "modules/auth/account-deletion.controller.ts @Get()",
  "modules/auth/account-deletion.controller.ts @Post()",
  "modules/auth/account-deletion.controller.ts @Delete()",
  // Confirming it is you, which closing a workspace asks for.
  "modules/auth/step-up.controller.ts @Get()",
  "modules/auth/step-up.controller.ts @Post('challenge')",
  "modules/auth/step-up.controller.ts @Post('verify')",
  "modules/auth/step-up.controller.ts @Post('email/start')",
  "modules/auth/step-up.controller.ts @Post('code')",
  // Google-first onboarding: "about you" and the plan, before a workspace exists.
  "modules/welcome/welcome.controller.ts @Put('profile')",
  "modules/welcome/welcome.controller.ts @Get('plan')",
  "modules/welcome/welcome.controller.ts @Post('trial/start')",
  "modules/welcome/welcome.controller.ts @Post('trial/verify')",
  "modules/welcome/welcome.controller.ts @Post('trial/google')",
  // Free trial with the number already verified at phone app sign-up (mobile roadmap P6).
  "modules/welcome/welcome.controller.ts @Post('trial/verified-phone')",
  "modules/welcome/welcome.controller.ts @Post('checkout')",
  // A coupon code typed on the plan step, before paying. It only prices the order; checkout checks the code again.
  "modules/welcome/welcome.controller.ts @Post('coupon-quote')",
  // The payment page at sign-up asks what the order will cost before opening it; nothing is created.
  "modules/welcome/welcome.controller.ts @Post('quote')",
  "modules/welcome/welcome.controller.ts @Post('payment/verify')",
  "modules/welcome/welcome.controller.ts @Post('checkout/cancel')",
].sort();

const SRC = join(__dirname, '..', '..');

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

describe('routes open during onboarding', () => {
  it('match the reviewed list exactly', () => {
    const found: string[] = [];
    for (const file of controllerFiles(SRC)) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (!line.includes('@AllowDuringOnboarding(')) return;
        // The route is the next HTTP method decorator. A class-level use opens
        // the whole controller but is listed here under its first route only;
        // either way the list changes and has to be reviewed.
        const route = lines.slice(index + 1).find((next) => /@(Get|Post|Put|Patch|Delete)\(/.test(next));
        found.push(`${relative(SRC, file).replace(/\\/g, '/')} ${route?.trim().match(/@(Get|Post|Put|Patch|Delete)\([^)]*\)/)?.[0]}`);
      });
    }
    expect(found.sort()).toEqual(OPEN_DURING_ONBOARDING);
  });
});
