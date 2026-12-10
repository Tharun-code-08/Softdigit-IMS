import { render } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeoManager } from './SeoManager';

const onMarketingHost = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/marketing-links', () => ({ isMarketingOnlyHost: () => onMarketingHost.value }));

function head() {
  return {
    title: document.title,
    description: document.head.querySelector('meta[name="description"]')?.getAttribute('content') ?? null,
    robots: document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null,
    canonical: document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
    ogUrl: document.head.querySelector('meta[property="og:url"]')?.getAttribute('content') ?? null,
  };
}

let go: (to: string) => void = () => {};
function Navigator() {
  const navigate = useNavigate();
  go = (to) => act(() => navigate(to));
  return null;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SeoManager />
      <Navigator />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  onMarketingHost.value = true;
  // The shell as the build writes it; the title is part of the head, so it is set after the head.
  document.head.innerHTML =
    '<meta name="description" content="shell" /><meta name="robots" content="index, follow" /><link rel="canonical" href="https://softdigitconsulting.com/" />';
  document.title = 'Shell title';
});

afterEach(() => {
  document.head.innerHTML = '';
});

describe('SeoManager on the public site', () => {
  it("gives a page its own title, description and canonical link instead of the home page's", () => {
    renderAt('/privacy');
    expect(head()).toMatchObject({
      title: 'Privacy Policy | SoftdigitIMS',
      canonical: 'https://softdigitconsulting.com/privacy/',
      ogUrl: 'https://softdigitconsulting.com/privacy/',
      robots: 'index, follow, max-image-preview:large',
    });
    expect(head().description).toMatch(/personal and business data/);
  });

  it('follows the visitor from page to page without a reload', () => {
    renderAt('/');
    expect(head().canonical).toBe('https://softdigitconsulting.com/');
    go('/terms');
    expect(head()).toMatchObject({ title: 'Terms of Service | SoftdigitIMS', canonical: 'https://softdigitconsulting.com/terms/' });
    go('/');
    expect(head().canonical).toBe('https://softdigitconsulting.com/');
    expect(head().title).toMatch(/^SoftdigitIMS: Inventory, Sales, Purchase & GST/);
  });

  it('keeps a path that is not a page out of search: noindex, no canonical, its own title', () => {
    renderAt('/signup');
    expect(head()).toMatchObject({ title: 'Page not found | SoftdigitIMS', robots: 'noindex, follow', canonical: null });
  });

  it('writes the tags that are missing from the document', () => {
    document.head.innerHTML = '';
    renderAt('/contact');
    expect(head().description).toMatch(/demo/i);
    expect(head().canonical).toBe('https://softdigitconsulting.com/contact/');
  });
});

describe('SeoManager on the app hosts', () => {
  it('changes nothing', () => {
    onMarketingHost.value = false;
    renderAt('/dashboard');
    expect(head()).toMatchObject({ title: 'Shell title', description: 'shell', robots: 'index, follow', canonical: 'https://softdigitconsulting.com/' });
  });
});
