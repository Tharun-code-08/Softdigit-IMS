/**
 * What search engines see of the marketing site, in one place: which pages they may index, each page's
 * title and description, and the head tags and sitemap built from them.
 *
 * Three things read this file: the build (vite.config.ts writes a real HTML file for every page, so a crawler
 * that does not run JavaScript still gets that page's own title and canonical link, plus sitemap.xml),
 * the browser (SeoManager keeps the same tags right while a visitor moves between pages) and the tests.
 * It loads in Node, so it imports nothing through the "@/" alias.
 *
 * A page of the marketing apex that is not listed here (the 404 page, a mistyped URL) is not indexed.
 */
import { PLAN_CATALOG } from './plans.ts';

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
    title: 'SoftdigitIMS: GST Billing & Inventory Software for Shops',
    description:
      'GST billing and inventory software for shops in India. Manage stock across stores, buy from suppliers, bill with GST and track payments. Start free.',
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
    lastModified: '2026-07-25',
  },
  {
    path: '/terms/',
    title: 'Terms of Service | SoftdigitIMS',
    description: 'The terms that apply when you use SoftdigitIMS, the cloud stock and GST billing software from Softdigit Consulting.',
    lastModified: '2026-07-25',
  },
  {
    path: '/cancellation/',
    title: 'Cancellation and Refund Policy | SoftdigitIMS',
    description: 'How to cancel a SoftdigitIMS subscription, what happens to your data afterwards, and when a refund applies.',
    lastModified: '2026-07-25',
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

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function jsonLd(data: unknown): string {
  // `<` is escaped so a description can never close the script element.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/** The structured data of a page: who runs the site on every page, what the product costs on the home page. */
export function structuredData(page: SeoPage): object[] {
  const organization = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_ORIGIN}/#organization`,
    name: SITE_NAME,
    url: `${SITE_ORIGIN}/`,
    logo: `${SITE_ORIGIN}/LandingPageLogo.svg`,
    email: SUPPORT_EMAIL,
    contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: SUPPORT_EMAIL, areaServed: 'IN', availableLanguage: ['en'] },
  };
  const website = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_ORIGIN}/#website`,
    name: SITE_NAME,
    alternateName: PRODUCT_NAME,
    url: `${SITE_ORIGIN}/`,
    inLanguage: 'en-IN',
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
  };
  if (page.path !== '/') return [organization, website];

  // The prices come from the same catalogue the pricing cards read, so this cannot drift from the page.
  const paid = [PLAN_CATALOG.pro.monthlyDisplay, PLAN_CATALOG.plus.monthlyDisplay];
  const software = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: PRODUCT_NAME,
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Inventory management and GST billing',
    operatingSystem: 'Web',
    url: `${SITE_ORIGIN}/`,
    description:
      'GST billing and inventory software for shops: point of sale and tax invoices, live stock across stores, purchasing, payments and reports.',
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: String(Math.min(...paid)),
      highPrice: String(Math.max(...paid)),
      offerCount: String(paid.length),
    },
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
  };
  return [organization, website, software];
}

/** Marks the part of index.html that the build fills with a page's head tags. */
export const SEO_HEAD_START = '<!--seo:start-->';
export const SEO_HEAD_END = '<!--seo:end-->';

/** Every title, description, canonical, social and structured-data tag of one page, as HTML for the <head>. */
export function renderSeoHead(page: SeoPage): string {
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const url = escapeHtml(canonicalUrl(page));
  const image = escapeHtml(OG_IMAGE_URL);
  const alt = escapeHtml(OG_IMAGE_ALT);
  const lines = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<meta name="robots" content="${ROBOTS_INDEX}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta property="og:locale" content="en_IN" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${alt}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    `<meta name="twitter:image:alt" content="${alt}" />`,
    ...structuredData(page).map(jsonLd),
  ];
  return `${SEO_HEAD_START}\n    ${lines.join('\n    ')}\n    ${SEO_HEAD_END}`;
}

/** Puts one page's head tags into the HTML of the app shell (index.html) between the markers. */
export function injectSeoHead(html: string, page: SeoPage): string {
  const start = html.indexOf(SEO_HEAD_START);
  const end = html.indexOf(SEO_HEAD_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`index.html needs ${SEO_HEAD_START} and ${SEO_HEAD_END} in its <head> for the SEO tags`);
  }
  return html.slice(0, start) + renderSeoHead(page) + html.slice(end + SEO_HEAD_END.length);
}

/** sitemap.xml: one entry per indexable page. Google ignores changefreq and priority, so they are left out. */
export function renderSitemap(pages: readonly SeoPage[] = SEO_PAGES): string {
  const entries = pages
    .map((page) => `  <url>\n    <loc>${escapeHtml(canonicalUrl(page))}</loc>\n    <lastmod>${page.lastModified}</lastmod>\n  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
