import { MessageCircle } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { trackEvent } from '@/lib/analytics';
import { salesWhatsAppUrl } from '@/lib/talk-to-us';

/**
 * Opens a WhatsApp chat with the sales number (build-time variable VITE_SALES_WHATSAPP) in a new tab.
 * Shows nothing when the number is not set or is not 8 to 15 digits.
 */
export function WhatsAppButton({ className, label = 'Chat on WhatsApp', location = 'contact_page' }: { className?: string; label?: string; /** Where on the site the button is, for the whatsapp_click event. */ location?: string }) {
  const href = salesWhatsAppUrl();
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackEvent('whatsapp_click', { location })}
      className={cn(
        'inline-flex h-10 items-center justify-center gap-2 rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground transition hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/45',
        className,
      )}
    >
      <MessageCircle className="h-4 w-4" aria-hidden="true" />
      {label}
    </a>
  );
}

export default WhatsAppButton;
