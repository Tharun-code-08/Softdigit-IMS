import { LandingOneTap } from '@/components/marketing/LandingOneTap';
import { SimpleLanding } from '@/components/marketing/SimpleLanding';

export function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900 antialiased dark:bg-background dark:text-foreground">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-100 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow-lg focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-primary"
      >
        Skip to main content
      </a>
      <LandingOneTap />
      <SimpleLanding />
    </div>
  );
}
