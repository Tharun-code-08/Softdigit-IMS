import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { TalkToUsForm } from '@/components/talk-to-us/TalkToUsForm';
import { WhatsAppButton } from '@/components/talk-to-us/WhatsAppButton';
import { BRAND } from '@/lib/brand';
import { SUPPORT_HOURS } from '@/lib/talk-to-us';

/** Public contact page: the "Talk to us" form, the support hours and a WhatsApp chat. */
export function ContactPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-muted/40 dark:text-foreground">
      <MarketingHeader />
      <main className="flex-1">
        <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Contact</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl dark:text-foreground">Talk to us</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Want a demo of {BRAND.productName}, a quote for a larger set-up, or help moving from Tally, Excel, Busy or Marg?
            Tell us a little about your business and we will call you.
          </p>

          <section aria-labelledby="what-next" className="mt-8">
            <h2 id="what-next" className="text-lg font-semibold text-slate-900 dark:text-foreground">What happens next</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              <li>You send the form below.</li>
              <li>Our team calls you within one working day, at the time you prefer.</li>
              <li>We understand your business, show you the product and give you a quote if you need one.</li>
            </ol>
            <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
              <strong className="font-semibold text-slate-900 dark:text-foreground">Support hours:</strong> {SUPPORT_HOURS}.
            </p>
          </section>

          <section aria-labelledby="contact-form" className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 dark:border-border dark:bg-card">
            <h2 id="contact-form" className="mb-4 text-lg font-semibold text-slate-900 dark:text-foreground">Request a call</h2>
            <TalkToUsForm source="contact_page" idPrefix="lead-page" />
          </section>

          <section aria-label="WhatsApp" className="mt-8 flex flex-wrap items-center gap-4">
            <WhatsAppButton />
          </section>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}

export default ContactPage;
