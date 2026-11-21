import { BRAND } from '@/lib/brand';
import { useCookieConsentStore } from '@/store/cookieConsentStore';

export function AppFooter() {
  const openPreferences = useCookieConsentStore((state) => state.setPreferencesOpen);

  return (
    <footer className="mx-auto mt-8 w-full max-w-[1400px] border-t border-border px-4 py-4 text-center text-xs text-muted-foreground sm:px-6">
      <span className="font-medium text-foreground/80">{BRAND.productName}</span>
      {' · '}
      {BRAND.poweredBy}
      {' · '}
      <button type="button" className="inline-flex min-h-6 items-center font-medium hover:text-foreground hover:underline" onClick={() => openPreferences(true)}>
        Cookie Preferences
      </button>
    </footer>
  );
}
