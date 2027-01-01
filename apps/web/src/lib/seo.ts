/**
 * What search engines see of the marketing site, in one place: which pages they may index, each page's
 * title and description, and the head tags and sitemap built from them.
 *
 * Three things read this file: the build (vite.config.ts writes a real HTML file for every page, so a crawler
 * that does not run JavaScript still gets that page's own title and canonical link, plus sitemap.xml),
 * the browser (SeoManager keeps the same tags right while a visitor moves between pages) and the tests.
 * It loads in Node, so it imports nothing through the "@/" alias. It also reaches the main bundle, so it holds only
 * the page list and small helpers; the head tags, structured data and sitemap (which carry the plan catalogue) are
 * built in seo-render.ts, which only the build and the tests load.
 *
 * A page of the marketing apex that is not listed here (the 404 page, a mistyped URL) is not indexed.
 */
export const SITE_ORIGIN = 'https://softdigitconsulting.com';
export const SITE_NAME = 'Softdigit Consulting';
export const PRODUCT_NAME = 'SoftdigitIMS';
export const SUPPORT_EMAIL = 'office@softdigitconsulting.com';
/** The picture a shared link shows (WhatsApp, LinkedIn, X). Made by scripts/generate-og-image.mjs. */
export const OG_IMAGE_URL = `${SITE_ORIGIN}/og-image.png`;
export const OG_IMAGE_ALT = 'SoftdigitIMS: stock, billing and GST in one simple app';

export interface SeoPage {
  /**
   * The canonical path. Every page but the home page ends in a slash: the web server writes each of them as
   * `<name>/index.html` and redirects `/name` to `/name/`, so the slash form is the address that answers 200.
   */
  path: string;
  /** About 60 characters or fewer, which is what a results page shows. */
  title: string;
  /** About 155 characters or fewer. */
  description: string;
  /** The day the page's content last changed (YYYY-MM-DD); goes into the sitemap. Keep it true. */
  lastModified: string;
}

export const SEO_PAGES: readonly SeoPage[] = [
  {
    path: '/',
    title: 'SoftdigitIMS: Inventory, Sales, Purchase & GST Software',
    description:
      'One platform for stock, sales, purchases and accounts, with GST billing, for shops, distributors and warehouses in India. Start a free trial, no card needed.',
    lastModified: '2026-12-10',
  },
  {
    path: '/pricing/',
    title: 'SoftdigitIMS Pricing: Plans for Shops and Distributors',
    description:
      'Compare SoftdigitIMS plans: users, shops, products and support side by side. Start a free trial, no card needed, or book a live demo.',
    lastModified: '2026-12-10',
  },
  {
    path: '/contact/',
    title: 'Talk to Us: Demo, Quote and Support | SoftdigitIMS',
    description:
      'Book a demo of SoftdigitIMS, ask for a quote for a larger set-up, or get help moving from Tally, Excel, Busy or Marg. We call you within one working day.',
    lastModified: '2026-12-09',
  },
  {
    path: '/privacy/',
    title: 'Privacy Policy | SoftdigitIMS',
    description:
      'What personal and business data SoftdigitIMS collects, how Softdigit Consulting uses and protects it, and the rights you have over it.',
    lastModified: '2027-01-01',
  },
  {
    path: '/terms/',
    title: 'Terms of Service | SoftdigitIMS',
    description: 'The terms that apply when you use SoftdigitIMS, the cloud stock and GST billing software from Softdigit Consulting.',
    lastModified: '2027-01-01',
  },
  {
    path: '/delete-account/',
    title: 'Delete Your Account | SoftdigitIMS',
    description: 'Ask for your SoftdigitIMS account to be deleted: what is erased, what the law makes us keep, and how to confirm it from your email.',
    lastModified: '2027-01-01',
  },
  {
    path: '/cancellation/',
    title: 'Cancellation and Refund Policy | SoftdigitIMS',
    description: 'How to cancel a SoftdigitIMS subscription, what happens to your data afterwards, and when a refund applies.',
    lastModified: '2027-01-01',
  },
];

/** The page a browser path belongs to, or null when it is not an indexable page. `/privacy` and `/privacy/` are one page. */
export function resolveSeoPage(pathname: string): SeoPage | null {
  const bare = pathname.replace(/\/+$/, '') || '/';
  return SEO_PAGES.find((page) => (page.path.replace(/\/$/, '') || '/') === bare) ?? null;
}

export function canonicalUrl(page: SeoPage): string {
  return `${SITE_ORIGIN}${page.path}`;
}

/** What the tab and the tags say on a marketing-host path that is not a page (the 404 screen). */
export const NOT_FOUND_TITLE = `Page not found | ${PRODUCT_NAME}`;

/** The robots meta of an indexable page. `max-image-preview:large` lets the social image show in results. */
export const ROBOTS_INDEX = 'index, follow, max-image-preview:large';
/** The robots meta of everything else; its links still count, but the page stays out of results. */
export const ROBOTS_NOINDEX = 'noindex, follow';
