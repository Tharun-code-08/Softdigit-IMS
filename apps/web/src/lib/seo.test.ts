import { describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import robots from '../../public/robots.txt?raw';
import { PLAN_CATALOG } from './plans';
import { SEO_PAGES, SITE_ORIGIN, canonicalUrl, resolveSeoPage } from './seo';
import { SEO_HEAD_END, SEO_HEAD_START, injectSeoHead, landingPricingFromEnv, renderSeoHead, renderSitemap, structuredData } from './seo-render';

const home = SEO_PAGES[0];
/** How a title reads inside an HTML tag. */
const inHtml = (text: string) => text.replace(/&/g, '&amp;');

describe('SEO pages', () => {
  it('lists the home page first and writes every other path as a folder with a trailing slash', () => {
    expect(home.path).toBe('/');
    for (const page of SEO_PAGES.slice(1)) {
      expect(page.path).toMatch(/^\/[a-z-]+\/$/);
    }
  });

  it('gives every page its own title and description, short enough to show in results', () => {
    expect(new Set(SEO_PAGES.map((p) => p.title)).size).toBe(SEO_PAGES.length);
    expect(new Set(SEO_PAGES.map((p) => p.description)).size).toBe(SEO_PAGES.length);
    for (const page of SEO_PAGES) {
      expect(page.title.length).toBeLessThanOrEqual(60);
      expect(page.description.length).toBeGreaterThanOrEqual(50);
      expect(page.description.length).toBeLessThanOrEqual(170);
      expect(page.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('never lists a page the public site does not have', () => {
    // On softdigitconsulting.com /login and /signup render the 404 screen: the app lives on its own host.
    const paths = SEO_PAGES.map((p) => p.path);
    expect(paths).not.toContain('/login/');
    expect(paths).not.toContain('/signup/');
    expect(paths.sort()).toEqual(['/', '/cancellation/', '/contact/', '/delete-account/', '/pricing/', '/privacy/', '/terms/']);
  });
});

describe('resolveSeoPage', () => {
  it('finds a page with or without the trailing slash', () => {
    expect(resolveSeoPage('/')?.path).toBe('/');
    expect(resolveSeoPage('/privacy')?.path).toBe('/privacy/');
    expect(resolveSeoPage('/privacy/')?.path).toBe('/privacy/');
    expect(resolveSeoPage('/contact//')?.path).toBe('/contact/');
  });

  it('returns null for anything else, which is how the 404 screen stays out of search', () => {
    expect(resolveSeoPage('/login')).toBeNull();
    expect(resolveSeoPage('/dashboard')).toBeNull();
    expect(resolveSeoPage('/privacy/extra')).toBeNull();
    expect(resolveSeoPage('/Privacy')).toBeNull();
  });
});

describe('renderSeoHead', () => {
  it('points the canonical link, og:url and sitemap entry at the page itself, not the home page', () => {
    const privacy = resolveSeoPage('/privacy')!;
    const head = renderSeoHead(privacy);
    expect(head).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/privacy/" />`);
    expect(head).toContain(`<meta property="og:url" content="${SITE_ORIGIN}/privacy/" />`);
    expect(head).toContain(`<title>${privacy.title}</title>`);
    expect(head).not.toContain(`href="${SITE_ORIGIN}/" />`);
  });

  it('asks for indexing and carries a large share image', () => {
    const head = renderSeoHead(home);
    expect(head).toContain('content="index, follow, max-image-preview:large"');
    expect(head).toContain(`<meta property="og:image" content="${SITE_ORIGIN}/og-image.png" />`);
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it('escapes text that would break out of an attribute', () => {
    const head = renderSeoHead({ path: '/', title: 'A "quoted" <b> & more', description: 'x'.repeat(60), lastModified: '2026-01-01' });
    expect(head).toContain('<title>A &quot;quoted&quot; &lt;b&gt; &amp; more</title>');
    expect(head).not.toContain('<b>');
  });

  it('writes valid structured data: the organisation everywhere, the product and its price on the home page', () => {
    const blocks = (page: (typeof SEO_PAGES)[number]) =>
      [...renderSeoHead(page).matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    expect(blocks(home).map((b) => b['@type'])).toEqual(['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage']);
    expect(blocks(resolveSeoPage('/pricing')!).map((b) => b['@type'])).toEqual(['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage']);
    expect(blocks(resolveSeoPage('/terms')!).map((b) => b['@type'])).toEqual(['Organization', 'WebSite']);

    // The price in the markup is the price on the pricing cards.
    const offers = structuredData(home).find((b) => (b as { '@type': string })['@type'] === 'SoftwareApplication') as {
      offers: { lowPrice: string; highPrice: string };
    };
    expect(offers.offers.lowPrice).toBe(String(PLAN_CATALOG.pro.monthlyDisplay));
    expect(offers.offers.highPrice).toBe(String(PLAN_CATALOG.plus.monthlyDisplay));
  });

  it("states the 2027 prices, before GST, only when the build asks for '2027'", () => {
    const software = (pricing: 'legacy' | '2027') =>
      structuredData(home, pricing).find((b) => (b as { '@type': string })['@type'] === 'SoftwareApplication') as {
        offers: { lowPrice: string; highPrice: string; offerCount: string; offers?: { name: string; price: string; priceCurrency: string; priceSpecification: { valueAddedTaxIncluded: boolean } }[] };
      };
    const legacy = software('legacy').offers;
    expect(legacy.lowPrice).toBe(String(PLAN_CATALOG.pro.monthlyDisplay));
    expect(legacy.offers).toBeUndefined();

    const next = software('2027').offers;
    expect([next.lowPrice, next.highPrice, next.offerCount]).toEqual(['30000', '60000', '2']);
    expect(next.offers?.map((o) => [o.name, o.price, o.priceCurrency, o.priceSpecification.valueAddedTaxIncluded])).toEqual([
      ['Starter', '30000', 'INR', false],
      ['Growth', '60000', 'INR', false],
    ]);
  });

  it('reads the build var: only the exact value 2027 switches the markup', () => {
    expect(landingPricingFromEnv('2027')).toBe('2027');
    expect(landingPricingFromEnv(' 2027 ')).toBe('2027');
    for (const other of [undefined, '', 'legacy', '2026', 'true']) expect(landingPricingFromEnv(other)).toBe('legacy');
  });
});

describe('injectSeoHead', () => {
  const shell = `<head>\n    ${SEO_HEAD_START}${SEO_HEAD_END}\n    <link rel="manifest" href="/m.json" />\n  </head>`;

  it('fills the marker block and leaves the rest of the shell alone', () => {
    const html = injectSeoHead(shell, home);
    expect(html).toContain('<link rel="manifest" href="/m.json" />');
    expect(html).toContain(`<title>${inHtml(home.title)}</title>`);
  });

  it('can be run again on its own output, which is how each page gets its file from the built index.html', () => {
    const asHome = injectSeoHead(shell, home);
    const asTerms = injectSeoHead(asHome, resolveSeoPage('/terms')!);
    expect(asTerms).toContain(`<link rel="canonical" href="${canonicalUrl(resolveSeoPage('/terms')!)}" />`);
    expect(asTerms).not.toContain(inHtml(home.title));
    expect(asTerms.match(/<title>/g)).toHaveLength(1);
    expect(asTerms.match(/rel="canonical"/g)).toHaveLength(1);
  });

  it('fails loudly if index.html loses its markers', () => {
    expect(() => injectSeoHead('<head></head>', home)).toThrow(/needs/);
  });
});

describe('index.html', () => {
  it('holds no second copy of the tags the build writes', () => {
    expect(indexHtml).toContain(SEO_HEAD_START);
    expect(indexHtml).toContain(SEO_HEAD_END);
    expect(indexHtml).not.toMatch(/<title>/);
    expect(indexHtml).not.toMatch(/rel="canonical"/);
    expect(indexHtml).not.toMatch(/name="description"/);
    expect(indexHtml).not.toMatch(/application\/ld\+json/);
  });

  it('links the crawler text only to pages that exist (the app host, and the public pages)', () => {
    const links = [...indexHtml.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
    for (const href of links) {
      expect(
        href.startsWith('https://app.softdigitconsulting.com/') || SEO_PAGES.some((p) => p.path === href),
        `${href} is neither an app link nor a listed page`,
      ).toBe(true);
    }
  });
});

describe('sitemap.xml', () => {
  const sitemap = renderSitemap();

  it('lists each page once at its canonical address, with its last-changed day', () => {
    for (const page of SEO_PAGES) {
      expect(sitemap).toContain(`<loc>${canonicalUrl(page)}</loc>`);
      expect(sitemap).toContain(`<lastmod>${page.lastModified}</lastmod>`);
    }
    expect(sitemap.match(/<url>/g)).toHaveLength(SEO_PAGES.length);
  });

  it('has no #section links, which search engines ignore', () => {
    expect(sitemap).not.toContain('#');
  });
});

describe('robots.txt', () => {
  it('names the sitemap the build writes', () => {
    expect(robots).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
  });

  it('does not slow crawlers down or block a public page', () => {
    expect(robots).not.toMatch(/^\s*crawl-delay\s*:/im);
    for (const page of SEO_PAGES) {
      const bare = page.path.replace(/\/$/, '') || '/';
      expect(robots, `robots.txt blocks ${bare}`).not.toMatch(new RegExp(`^Disallow:\\s*${bare}\\s*$`, 'm'));
    }
  });
});
