/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  /** The Control Center (apps/admin) address; the old platform page links to it when set. */
  readonly VITE_ADMIN_URL?: string;
  readonly VITE_GOOGLE_ANALYTICS_ID?: string;
  /**
   * The sales WhatsApp number for the "Chat on WhatsApp" button, digits only with the country code
   * (for example 919876543210). Read at build time; when it is missing or not 8 to 15 digits the button is not shown.
   */
  readonly VITE_SALES_WHATSAPP?: string;
  /**
   * Which plans the public pages show when the plan catalogue request fails, and which prices the page markup
   * (structured data) states: 'legacy' (the default) or '2027'. Set it to '2027' only after the pricing flag is on for
   * everyone (docs/pricing-go-live-checklist.md, "Stage 4: landing").
   */
  readonly VITE_LANDING_PRICING?: string;
  /** The launch coupon's code. The launch ribbon shows only when it is set and 31 January 2027 (India time) has not passed. */
  readonly VITE_LAUNCH_OFFER_CODE?: string;
  /** True only when the bundle was built on Vercel (see vite.config.ts). */
  readonly VITE_ON_VERCEL: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
