import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { resolveAuthHref } from '@/lib/marketing-links';
import { useLandingSession } from '@/hooks/use-landing-session';

/** A link that stays in the app when it can, and leaves it when it must (the app lives on another origin). */
function GoLink({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  return href.startsWith('/') && !href.startsWith('//') ? (
    <Link to={href} className={className}>{children}</Link>
  ) : (
    <a href={href} className={className}>{children}</a>
  );
}

const NAVY = '#173e73';
const BLOB = '#d6e4f5';

const KEYFRAMES = `
@keyframes nf-spark { 0%, 100% { opacity: 1; } 50% { opacity: .25; } }
@keyframes nf-sway { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(6px); } }
`;

/** A cable pulled out of its socket: the page's connection to what was asked for is broken. */
function UnpluggedCable({ className }: { className?: string }) {
  const body = '#2b4c96';
  const shine = '#3d63b5';
  return (
    <svg viewBox="0 0 400 700" overflow="visible" className={className} aria-hidden>
      <style>{KEYFRAMES}</style>
      {/* Socket end, hanging from the top. */}
      <path d="M1600 40 H175 Q140 40 140 75 V232" fill="none" stroke={NAVY} strokeWidth="11" strokeLinecap="round" />
      <rect x="124" y="226" width="32" height="26" rx="6" fill={NAVY} />
      <path d="M104 320 V272 Q104 248 128 248 H152 Q176 248 176 272 V320 Z" fill={body} />
      <path d="M104 320 V272 Q104 248 128 248 H140 Q176 270 150 320 Z" fill={shine} opacity=".55" />
      <rect x="92" y="318" width="96" height="11" rx="2" fill={NAVY} />

      {/* Sparks around the gap. */}
      <g stroke={NAVY} strokeWidth="6" strokeLinecap="round" className="motion-safe:animate-[nf-spark_1.6s_ease-in-out_infinite]">
        <path d="M70 356 L52 340" />
        <path d="M90 344 V322" />
        <path d="M60 380 H36" />
      </g>
      <g stroke={NAVY} strokeWidth="6" strokeLinecap="round" className="motion-safe:animate-[nf-spark_1.6s_ease-in-out_infinite]" style={{ animationDelay: '-0.8s' }}>
        <path d="M206 424 V448" />
        <path d="M216 402 L232 418" />
        <path d="M218 382 H246" />
      </g>

      {/* Plug end, coming up from below; it sways a little, as if just let go. */}
      <g className="motion-safe:animate-[nf-sway_3.2s_ease-in-out_infinite]">
        <rect x="118" y="392" width="12" height="50" rx="4" fill={NAVY} />
        <rect x="150" y="392" width="12" height="50" rx="4" fill={NAVY} />
        <rect x="92" y="438" width="96" height="11" rx="2" fill={NAVY} />
        <path d="M104 449 H176 V500 Q176 524 152 524 H128 Q104 524 104 500 Z" fill={body} />
        <path d="M104 449 H140 Q118 490 150 524 H128 Q104 524 104 500 Z" fill={shine} opacity=".55" />
        <rect x="124" y="522" width="32" height="28" rx="6" fill={NAVY} />
      </g>
      <path d="M140 548 V612 Q140 652 100 652 H-140 Q-180 652 -180 692 V1600" fill="none" stroke={NAVY} strokeWidth="11" strokeLinecap="round" />
    </svg>
  );
}

const PILL = 'inline-flex items-center justify-center rounded-full font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73]';

/**
 * The page for an address that leads nowhere: the message and a way home on the left, an
 * unplugged cable on a soft blue wave on the right. Only the logo and sign-in sit up top.
 */
export function NotFoundPage() {
  const session = useLandingSession();
  const account = session.signedIn
    ? { label: BRAND.dashboardCta, href: session.dashboardHref }
    : { label: 'Log in', href: resolveAuthHref('/login') };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-white text-slate-900 antialiased">
      {/* The blue wave behind the picture, on wide screens. */}
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-y-0 right-0 hidden h-full w-[68%] lg:block" aria-hidden>
        <path
          d="M0 0 C 40 190, 290 290, 450 380 C 560 440, 560 560, 650 605 C 770 660, 880 650, 880 770 C 880 880, 580 880, 440 1000 L 1000 1000 L 1000 0 Z"
          fill={BLOB}
        />
      </svg>

      <header className="relative z-10">
        <div className="mx-auto flex h-20 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" aria-label={`${BRAND.companyName} home`} className="shrink-0">
            <img src="/LandingPageLogo.svg" alt={BRAND.companyName} width={160} height={40} className="h-8 w-auto" />
          </Link>
          <GoLink href={account.href} className={cn(PILL, 'bg-[#173e73] px-5 py-2 text-sm text-white hover:bg-[#0f2547]')}>
            {account.label}
          </GoLink>
        </div>
      </header>

      <main id="main" className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 items-center gap-6 px-4 sm:px-6 lg:grid-cols-2 lg:pb-16">
        <section aria-labelledby="not-found-heading" className="py-10 text-center lg:py-0">
          <p className="text-[7rem] font-bold leading-none tracking-[-0.04em] text-[#173e73] sm:text-[10rem]">404</p>
          <h1 id="not-found-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
            Page Not Found
          </h1>
          <p className="mx-auto mt-5 max-w-md text-lg leading-relaxed text-slate-500">
            We’re sorry, the page you asked for could not be found. Please go back to the homepage.
          </p>
          <GoLink
            href="/"
            className={cn(PILL, 'mt-9 bg-[#173e73] px-12 py-4 text-base uppercase tracking-wide text-white shadow-[0_18px_36px_-16px_rgba(23,62,115,0.8)] hover:bg-[#0f2547]')}
          >
            Go home
          </GoLink>
        </section>

        {/* The picture: on its own blue panel on narrow screens, on the wave on wide ones. */}
        <div className="relative -mx-4 flex justify-center overflow-hidden rounded-t-[3rem] bg-[#d6e4f5] px-4 pt-10 sm:-mx-6 lg:mx-0 lg:overflow-visible lg:rounded-none lg:bg-transparent lg:p-0">
          <UnpluggedCable className="h-72 w-auto translate-x-10 sm:h-96 lg:h-[34rem] lg:translate-x-24" />
        </div>
      </main>
    </div>
  );
}
