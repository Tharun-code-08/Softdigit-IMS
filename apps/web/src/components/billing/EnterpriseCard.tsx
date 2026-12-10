import { Check } from '@/components/ui/icons';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';
import { ENTERPRISE_PLAN } from '@/lib/plans';

/** Not a plan to buy: the team quotes it, so its button opens the Talk to us form (never blocked by checkout state). */
export function EnterpriseCard({ source }: { source: 'enterprise_card' | 'pricing_page' }) {
  return (
    <section aria-labelledby="enterprise-plan" className="flex flex-col gap-6 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-[0_10px_26px_rgba(15,23,42,0.06)] md:flex-row md:items-center md:justify-between dark:border-border dark:bg-card dark:text-foreground">
      <div>
        <div className="flex items-center gap-2">
          <h3 id="enterprise-plan" className="text-xl font-semibold text-slate-900 dark:text-foreground">{ENTERPRISE_PLAN.name}</h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-muted dark:text-slate-300">{ENTERPRISE_PLAN.badge}</span>
        </div>
        <p className="mt-3 text-2xl font-bold text-slate-900 dark:text-foreground">{ENTERPRISE_PLAN.price}</p>
        <ul className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {ENTERPRISE_PLAN.features.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-sm text-slate-900 dark:text-foreground">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </div>
      <TalkToUsButton
        source={source}
        unstyled
        className="motion-marketing-cta shrink-0 rounded-xl border border-slate-200 bg-white px-6 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 dark:border-border dark:bg-card dark:text-foreground dark:hover:bg-muted"
      >
        {ENTERPRISE_PLAN.cta}
      </TalkToUsButton>
    </section>
  );
}
