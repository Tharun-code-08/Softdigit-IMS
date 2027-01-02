import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SYSTEM_ACCESS_KEY } from '../decorators/system-access.decorator';

/**
 * Every @Public() route and the access it runs with (#239). A public route has
 * no signed-in tenant: "system" ones may read across companies (RLS bypassed)
 * and say why with @SystemAccess; "none" ones see no tenant data at all. A new
 * public route, or a change of access, must be added here on purpose.
 */
const PUBLIC_ROUTES: Record<string, 'system' | 'none'> = {
  'AppVersionsController.minimum': 'none',
  'AuthController.clearFunctionalCookies': 'none',
  'AuthController.inviteAccept': 'system',
  'AuthController.inviteJoinWithPassword': 'system',
  'AuthController.invitePreview': 'system',
  'AuthController.login': 'system',
  'AuthController.mfaLoginSend': 'system',
  'AuthController.mfaLoginVerify': 'system',
  'AuthController.mobileGoogleConfirmSignup': 'system',
  'AuthController.mobileGoogleExchange': 'system',
  'AuthController.mobileGoogleLink': 'system',
  'AuthController.mobileGoogleStart': 'system',
  'AuthController.mobileInviteAccept': 'system',
  'AuthController.mobileLogin': 'system',
  'AuthController.mobileMfaLoginVerify': 'system',
  'AuthController.mobilePhoneEmailVerify': 'system',
  'AuthController.mobilePhoneStart': 'system',
  'AuthController.mobilePhoneVerify': 'system',
  'AuthController.mobilePasswordResetComplete': 'system',
  'AuthController.mobileRefresh': 'system',
  'AuthController.mobileStaffCode': 'system',
  'AuthController.mobileSignInOptions': 'none',
  'AuthController.mobileSignupEmailVerify': 'system',
  'AuthController.mobileSignupPhoneStart': 'system',
  'AuthController.mobileSignupPhoneVerify': 'system',
  'AuthController.mobileSignupStart': 'system',
  'AuthController.passwordResetLinkComplete': 'system',
  'AuthController.passwordResetLinkPreview': 'system',
  'AuthController.passwordResetOtpComplete': 'system',
  'AuthController.passwordResetRequest': 'system',
  'AuthController.refresh': 'system',
  'BackupController.googleCallback': 'system',
  'BillingController.verifyPayment': 'system',
  'BillingWebhookController.handleRazorpay': 'system',
  'EmailChangeController.confirm': 'system',
  'EmailPreferencesController.preview': 'system',
  'EmailPreferencesController.resubscribe': 'system',
  'EmailPreferencesController.unsubscribe': 'system',
  'FlowEndpointController.handle': 'system',
  'GoogleOnboardingController.appBegin': 'system',
  'GoogleOnboardingController.callback': 'system',
  'GoogleOnboardingController.cancel': 'system',
  'GoogleOnboardingController.claim': 'system',
  'GoogleOnboardingController.configuration': 'system',
  'GoogleOnboardingController.confirmSignup': 'system',
  'GoogleOnboardingController.finish': 'system',
  'GoogleOnboardingController.link': 'system',
  'GoogleOnboardingController.oneTap': 'system',
  'GoogleOnboardingController.snapshot': 'system',
  'GoogleOnboardingController.start': 'system',
  'HealthController.health': 'none',
  'HealthController.live': 'none',
  'HealthController.ready': 'none',
  'MailInboundController.handle': 'system',
  'PostalCodesController.lookup': 'none',
  'PublicBookingController.book': 'system',
  'PublicBookingController.page': 'system',
  'PublicCalendarController.read': 'system',
  'PublicChatController.page': 'system',
  'PublicChatController.read': 'system',
  'PublicChatController.script': 'system',
  'PublicChatController.send': 'system',
  'PublicChatController.start': 'system',
  'PublicFeedbackController.page': 'system',
  'PublicFeedbackController.submit': 'system',
  'PublicFormsController.google': 'system',
  'PublicFormsController.hook': 'system',
  'PublicFormsController.page': 'system',
  'PublicFormsController.submit': 'system',
  'PublicLeadsController.submit': 'system',
  'PublicMarketplacesController.get': 'system',
  'PublicMarketplacesController.post': 'system',
  'PublicAccountDeletionController.start': 'system',
  'PublicAccountDeletionController.confirm': 'system',
  'PublicMailStopController.page': 'system',
  'PublicMailStopController.stop': 'system',
  'PublicMetaController.receive': 'system',
  'PublicMetaController.verify': 'none',
  'PublicPlansController.plans': 'system',
  'QuotationPortalController.accept': 'system',
  'QuotationPortalController.decline': 'system',
  'QuotationPortalController.getQuote': 'system',
  'QuotationPortalController.requestRevision': 'system',
  'RestoreKeyController.restore': 'system',
  'RestoreKeyController.start': 'none',
  'ReturnsController.acknowledgeSupplierPublic': 'system',
  'ReturnsController.getSupplierPublic': 'system',
  'SesEventsController.handle': 'system',
  'SupplierPortalController.requestLink': 'system',
  'SupplierPortalController.session': 'system',
  'SupplierPortalController.submitQuote': 'system',
  'SuppliersController.confirmDeletion': 'system',
  'WhatsAppWebhookController.receive': 'system',
  'WhatsAppWebhookController.verify': 'none',
};

type Route = { route: string; isPublic: boolean; reason: string | undefined };

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

/** Every route handler of every controller, with its public flag and system access reason. */
function routes(): Route[] {
  const src = join(__dirname, '..', '..');
  return controllerFiles(src).flatMap((file) =>
    Object.values(require(file) as Record<string, unknown>)
      .filter((value): value is new (...args: never[]) => unknown => typeof value === 'function')
      .filter((cls) => Reflect.getMetadata(PATH_METADATA, cls) !== undefined)
      .flatMap((cls) =>
        Object.getOwnPropertyNames(cls.prototype)
          .filter((name) => name !== 'constructor')
          .map((name) => ({ name, handler: (cls.prototype as Record<string, unknown>)[name] }))
          .filter(({ handler }) => typeof handler === 'function' && Reflect.getMetadata(METHOD_METADATA, handler as object) !== undefined)
          .map(({ name, handler }) => {
            const h = handler as object;
            return {
              route: `${cls.name}.${name}`,
              isPublic: Boolean(Reflect.getMetadata(IS_PUBLIC_KEY, h) ?? Reflect.getMetadata(IS_PUBLIC_KEY, cls)),
              reason: (Reflect.getMetadata(SYSTEM_ACCESS_KEY, h) ?? Reflect.getMetadata(SYSTEM_ACCESS_KEY, cls)) as string | undefined,
            };
          }),
      ),
  );
}

describe('public routes and their tenant access (#239)', () => {
  const all = routes();
  const publicRoutes = all.filter((r) => r.isPublic);

  it('finds the routes', () => {
    expect(all.length).toBeGreaterThan(200);
    expect(publicRoutes.length).toBeGreaterThan(30);
  });

  it('lists every public route with the access it runs with', () => {
    const actual = Object.fromEntries(publicRoutes.map((r) => [r.route, r.reason ? 'system' : 'none']).sort(([a], [b]) => a.localeCompare(b)));
    expect(actual).toEqual(PUBLIC_ROUTES);
  });

  it('gives a reason for every grant, and grants system access only to public routes', () => {
    expect(publicRoutes.filter((r) => r.reason !== undefined && r.reason.trim().length < 20).map((r) => r.route)).toEqual([]);
    // On a signed-in route @SystemAccess would do nothing; it must not look as if it did.
    expect(all.filter((r) => !r.isPublic && r.reason !== undefined).map((r) => r.route)).toEqual([]);
  });
});
