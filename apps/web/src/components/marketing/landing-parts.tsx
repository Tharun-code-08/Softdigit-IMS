import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { trackCtaClick, trackEvent } from '@/lib/analytics';
import { resolveAuthHref } from '@/lib/marketing-links';

/**
 * The small pieces the landing and pricing pages share. Brand colours only: white and slate, the navy for key words,
 * buttons and the bands, and the logo's indigo for the hand-drawn marks. The product mock-ups read the navy through
 * --lp-accent.
 */

export const NAVY = '#173e73';
export const THEME = { '--lp-accent': NAVY, '--lp-on-accent': '#ffffff' } as CSSProperties;

export type CtaStyle = 'primary' | 'outline' | 'onDark' | 'onDarkOutline' | 'small';

/** The look of the outline link, for a button that opens the Talk to us form instead of a page. */
export const OUTLINE_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-[#173e73] ring-1 ring-[#173e73]/30 transition hover:ring-[#173e73] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73]';

/** The outline look on a dark band. */
export const ON_DARK_OUTLINE_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-[15px] font-semibold text-white ring-1 ring-white/40 transition hover:bg-white/10 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

/**
 * A sign-in / sign-up / in-page link; auth paths move to the app host on the marketing domain.
 * `plan` (a plan id such as 'trial' or 'pro') makes a click also send the plan_click event for the pricing cards.
 */
export function Cta({ href, label, style, location, className, plan }: { href: string; label: string; style: CtaStyle; location: string; className?: string; plan?: string }) {
  const resolved = href.startsWith('#') ? href : resolveAuthHref(href);
  const classes = cn(
    'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2',
    style === 'primary' && 'bg-[#173e73] px-6 py-3 text-[15px] text-white shadow-[0_12px_24px_-12px_rgba(23,62,115,0.7)] hover:bg-[#1f4d8c] focus-visible:outline-[#173e73]',
    style === 'outline' && 'bg-white px-6 py-3 text-[15px] text-[#173e73] ring-1 ring-[#173e73]/30 hover:ring-[#173e73] focus-visible:outline-[#173e73]',
    style === 'onDark' && 'bg-white px-6 py-3 text-[15px] text-[#173e73] hover:bg-slate-100 focus-visible:outline-white',
    style === 'onDarkOutline' && 'px-6 py-3 text-[15px] text-white ring-1 ring-white/40 hover:bg-white/10 focus-visible:outline-white',
    style === 'small' && 'bg-[#173e73] px-4 py-2 text-[13px] text-white hover:bg-[#1f4d8c] focus-visible:outline-[#173e73]',
    className,
  );
  const onClick = () => {
    if (plan) trackEvent('plan_click', { plan, location });
    trackCtaClick(href, location, label);
  };
  const content = (
    <>
      {label}
      {style === 'primary' || style === 'onDark' ? <ArrowRight className="h-4 w-4" aria-hidden /> : null}
    </>
  );
  if (resolved.startsWith('/') && !resolved.startsWith('//')) {
    return <Link to={resolved} className={classes} onClick={onClick}>{content}</Link>;
  }
  return <a href={resolved} className={classes} onClick={onClick}>{content}</a>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[13px] font-semibold uppercase tracking-[0.16em] text-[#173e73]', className)}>{children}</p>;
}

export function Tick({ className }: { className?: string }) {
  return (
    <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#173e73]/10 text-[#173e73]', className)} aria-hidden>
      <Check className="h-3 w-3" />
    </span>
  );
}

/** A marker stroke under a word, drawn by hand. */
export function Marked({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-block whitespace-nowrap">
      <span className="relative z-10">{children}</span>
      <svg viewBox="0 0 200 20" preserveAspectRatio="none" className="absolute -bottom-[0.12em] left-[-2%] z-0 h-[0.32em] w-[104%] text-[#2d2bb8]/35" aria-hidden>
        <path d="M3 13 C 45 5, 110 4, 197 9" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/**
 * A product picture drawn in code, with its description for screen readers. The pictures are illustrations with
 * sample figures, not photographs of a customer's data.
 */
export function Illustration({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <figure role="img" aria-label={label} className={cn('m-0', className)}>
      {children}
    </figure>
  );
}
