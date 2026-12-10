/**
 * The head tags, structured data and sitemap of the public pages, built from the page list in seo.ts.
 *
 * Only the build (vite.config.ts) and the tests load this file: it carries the plan catalogue and the FAQ, which the
 * main bundle must not. It loads in Node, so it imports nothing through the "@/" alias.
 *
 * Prices in the structured data follow the build var VITE_LANDING_PRICING ('legacy', the default, or '2027'): the plans
 * the checkout charges when the page is built. The FAQPage carries the same words as the visible FAQ for that version.
 */
import { faqPlansForBuild, faqStructuredData, landingFaq } from './landing-faq.ts';
import { GENERATED_CATALOGUE_2027 } from './plan-catalogue.ts';
import { PLAN_CATALOG } from './plans.ts';
import {
  OG_IMAGE_ALT,
  OG_IMAGE_URL,
  PRODUCT_NAME,
  ROBOTS_INDEX,
  SEO_PAGES,
  SITE_NAME,
  SITE_ORIGIN,
  SUPPORT_EMAIL,
  canonicalUrl,
  type SeoPage,
} from './seo.ts';

/** Which plans the page's markup describes: what the checkout charges when the page is built. */
export type LandingPricing = 'legacy' | '2027';

/** The build var VITE_LANDING_PRICING: '2027' only when it says so exactly, anything else reads as 'legacy'. */
export function landingPricingFromEnv(value: string | undefined): LandingPricing {
  return value?.trim() === '2027' ? '2027' : 'legacy';
}

/** Marks the part of index.html that the build fills with a page's head tags. */
export const SEO_HEAD_START = '<!--seo:start-->';
export const SEO_HEAD_END = '<!--seo:end-->';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function jsonLd(data: unknown): string {
  // `<` is escaped so a description can never close the script element.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

const SOFTWARE_DESCRIPTION =
  'Inventory, sales, purchasing and accounts software with GST billing: point of sale and tax invoices, live stock across shops, purchasing, payments and reports.';

/** What the product costs, in the plans the page is built for. */
function offers(pricing: LandingPricing): object {
  if (pricing === '2027') {
    const paid = GENERATED_CATALOGUE_2027.plans.filter((plan) => plan.yearlyPaise != null);
    const rupees = (plan: (typeof paid)[number]) => String((plan.yearlyPaise ?? 0) / 100);
    const prices = paid.map((plan) => (plan.yearlyPaise ?? 0) / 100);
    return {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: String(Math.min(...prices)),
      highPrice: String(Math.max(...prices)),
      offerCount: String(paid.length),
      offers: paid.map((plan) => ({
        '@type': 'Offer',
        name: plan.name,
        priceCurrency: 'INR',
        price: rupees(plan),
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          priceCurrency: 'INR',
          price: rupees(plan),
          unitCode: 'ANN',
          valueAddedTaxIncluded: false,
        },
      })),
    };
  }
  // Today's plans: the monthly prices the cards show.
  const paid = [PLAN_CATALOG.pro.monthlyDisplay, PLAN_CATALOG.plus.monthlyDisplay];
  return {
    '@type': 'AggregateOffer',
    priceCurrency: 'INR',
    lowPrice: String(Math.min(...paid)),
    highPrice: String(Math.max(...paid)),
    offerCount: String(paid.length),
  };
}

/** The pages that describe the product and its plans carry the product and the FAQ. */
const PRODUCT_PAGES = ['/', '/pricing/'];

/** The structured data of a page: who runs the site on every page, the product, its price and the FAQ on the pages that sell it. */
export function structuredData(page: SeoPage, pricing: LandingPricing = 'legacy'): object[] {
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
  if (!PRODUCT_PAGES.includes(page.path)) return [organization, website];

  const software = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: PRODUCT_NAME,
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Inventory management and GST billing',
    operatingSystem: 'Web',
    url: `${SITE_ORIGIN}/`,
    description: SOFTWARE_DESCRIPTION,
    offers: offers(pricing),
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
  };
  return [organization, website, software, faqStructuredData(landingFaq(faqPlansForBuild(pricing)))];
}

/** Every title, description, canonical, social and structured-data tag of one page, as HTML for the <head>. */
export function renderSeoHead(page: SeoPage, pricing: LandingPricing = 'legacy'): string {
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
    ...structuredData(page, pricing).map(jsonLd),
  ];
  return `${SEO_HEAD_START}\n    ${lines.join('\n    ')}\n    ${SEO_HEAD_END}`;
}

/** Puts one page's head tags into the HTML of the app shell (index.html) between the markers. */
export function injectSeoHead(html: string, page: SeoPage, pricing: LandingPricing = 'legacy'): string {
  const start = html.indexOf(SEO_HEAD_START);
  const end = html.indexOf(SEO_HEAD_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`index.html needs ${SEO_HEAD_START} and ${SEO_HEAD_END} in its <head> for the SEO tags`);
  }
  return html.slice(0, start) + renderSeoHead(page, pricing) + html.slice(end + SEO_HEAD_END.length);
}

/** sitemap.xml: one entry per indexable page. Google ignores changefreq and priority, so they are left out. */
export function renderSitemap(pages: readonly SeoPage[] = SEO_PAGES): string {
  const entries = pages
    .map((page) => `  <url>\n    <loc>${escapeHtml(canonicalUrl(page))}</loc>\n    <lastmod>${page.lastModified}</lastmod>\n  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
