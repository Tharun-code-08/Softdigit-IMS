import type { ConfigService } from '@nestjs/config';
import { configuredWebOrigin, DEV_WEB_ORIGIN } from './web-link-config';

/**
 * The web app's public address, which every link in every email starts with (invitations,
 * password resets, quote portals, security alerts, plan and receipt mails, unsubscribe pages).
 * See web-link-config.ts for the rule and for why production refuses to start without one.
 */
export function resolvePublicWebOrigin(config: ConfigService): string {
  return configuredWebOrigin((name) => config.get<string>(name)) ?? DEV_WEB_ORIGIN;
}

/** Supplier quote link; the signed token is the supplier's only credential. */
export function buildSupplierPortalSubmitUrl(config: ConfigService, token: string): string {
  const origin = resolvePublicWebOrigin(config);
  return `${origin}/supplier-portal/submit?token=${encodeURIComponent(token)}`;
}

export function buildSupplierDeleteConfirmUrl(config: ConfigService, token: string): string {
  const origin = resolvePublicWebOrigin(config);
  return `${origin}/supplier-delete/confirm?token=${encodeURIComponent(token)}`;
}

export function buildSupplierReturnAckUrl(config: ConfigService, token: string): string {
  const origin = resolvePublicWebOrigin(config);
  return `${origin}/returns/acknowledge?token=${encodeURIComponent(token)}`;
}

/** Customer quotation review portal (no login — token in URL). */
export function buildQuotationPortalReviewUrl(config: ConfigService, portalToken: string): string {
  const origin = resolvePublicWebOrigin(config);
  return `${origin}/quotation-portal/review?token=${encodeURIComponent(portalToken)}`;
}

export function buildUserInviteAcceptUrl(config: ConfigService, token: string): string {
  const origin = resolvePublicWebOrigin(config);
  return `${origin}/invite/accept?token=${encodeURIComponent(token)}`;
}

export function buildPasswordResetUrl(config: ConfigService, token: string): string {
  const origin = resolvePublicWebOrigin(config);
  return `${origin}/reset-password?token=${encodeURIComponent(token)}`;
}
