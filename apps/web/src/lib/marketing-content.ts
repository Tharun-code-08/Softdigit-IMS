import { BRAND } from '@/lib/brand';

export type MarketingCta = {
  label: string;
  href: string;
};

export type MarketingNavLink = {
  label: string;
  href: string;
};

export type MarketingFooterLink = {
  label: string;
  href: string;
};

export type MarketingFooterColumn = {
  heading: string;
  links: MarketingFooterLink[];
};

export const MARKETING_NAV: MarketingNavLink[] = [
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Features', href: '#features' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'FAQ', href: '#faq' },
  { label: 'Contact', href: '/contact' },
];

export const MARKETING_FOOTER = {
  tagline: 'Retail inventory and procurement software for multi-store businesses.',
  navColumns: [
    {
      heading: 'Product',
      links: [
        { label: 'Features', href: '#features' },
        { label: BRAND.productName, href: '#ims' },
        { label: 'Pricing', href: '#pricing' },
      ],
    },
    {
      heading: 'Company',
      links: [
        { label: 'Contact', href: '/contact' },
        { label: 'Sign in', href: '/login' },
        { label: 'Privacy Policy', href: '/privacy' },
        { label: 'Terms of Service', href: '/terms' },
        { label: 'Cancellation Policy', href: '/cancellation' },
      ],
    },
  ] satisfies MarketingFooterColumn[],
  privacyUrl: '/privacy' as string | null,
  termsUrl: '/terms' as string | null,
  socialLinks: {
    linkedin: null as string | null,
    twitter: null as string | null,
  },
};
