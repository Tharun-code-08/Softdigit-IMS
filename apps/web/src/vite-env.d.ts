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
  /** True only when the bundle was built on Vercel (see vite.config.ts). */
  readonly VITE_ON_VERCEL: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
