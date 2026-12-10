import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { isMarketingOnlyHost } from '@/lib/marketing-links';
import {
  NOT_FOUND_TITLE,
  ROBOTS_INDEX,
  ROBOTS_NOINDEX,
  canonicalUrl,
  resolveSeoPage,
  type SeoPage,
} from '@/lib/seo';

function setMeta(attribute: 'name' | 'property', key: string, content: string) {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attribute, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
}

function setCanonical(href: string | null) {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (href === null) {
    link?.remove();
    return;
  }
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

/**
 * Writes a page's tab title, description, canonical link, robots rule and share tags into the document.
 * The build already writes the right ones into each page's HTML (see vite.config.ts); this keeps them right
 * when a visitor moves between pages without a reload, and for a path that is not a page at all.
 */
export function applySeo(page: SeoPage | null) {
  if (!page) {
    // The 404 screen: no canonical, and out of search results.
    document.title = NOT_FOUND_TITLE;
    setMeta('name', 'robots', ROBOTS_NOINDEX);
    setCanonical(null);
    return;
  }
  const url = canonicalUrl(page);
  document.title = page.title;
  setMeta('name', 'description', page.description);
  setMeta('name', 'robots', ROBOTS_INDEX);
  setCanonical(url);
  setMeta('property', 'og:title', page.title);
  setMeta('property', 'og:description', page.description);
  setMeta('property', 'og:url', url);
  setMeta('name', 'twitter:title', page.title);
  setMeta('name', 'twitter:description', page.description);
}

/**
 * Search tags for the public site (softdigitconsulting.com). The app hosts keep the title the
 * DocumentTitleManager gives them and are untouched here.
 */
export function SeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (!isMarketingOnlyHost()) return;
    applySeo(resolveSeoPage(pathname));
  }, [pathname]);

  return null;
}
