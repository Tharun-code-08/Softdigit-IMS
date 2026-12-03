import { Link } from 'react-router-dom';
import { BRAND } from '@/lib/brand';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import {
  TRUST_CONTACT_EMAIL,
  TRUST_CONTROLS,
  TRUST_EVIDENCE,
  TRUST_LAST_REVIEWED,
  type TrustStatus,
} from '@/lib/trust-content';

const STATUS_LABEL: Record<TrustStatus, string> = {
  done: 'Done',
  'in-progress': 'In progress',
  planned: 'Planned',
};

const STATUS_CLASS: Record<TrustStatus, string> = {
  done: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  'in-progress': 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  planned: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-10 scroll-mt-24">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-foreground">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{children}</div>
    </section>
  );
}

function Mail({ subject }: { subject: string }) {
  return (
    <a href={`mailto:${TRUST_CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`} className="text-primary underline">
      {TRUST_CONTACT_EMAIL}
    </a>
  );
}

export function SecurityPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-muted/40 dark:text-foreground">
      <MarketingHeader />
      <main className="flex-1">
        <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Trust</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl dark:text-foreground">
            Security at {BRAND.productName}
          </h1>
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Last reviewed: {TRUST_LAST_REVIEWED}</p>
          <p className="mt-6 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Your stock, sales and accounts are the core of your business. This page explains how we protect them and
            shows the evidence, including what is still in progress.
          </p>

          <Section title="How your data is protected">
            <ul className="grid gap-4 sm:grid-cols-2">
              {TRUST_CONTROLS.map((control) => (
                <li
                  key={control.title}
                  className="rounded-lg border border-slate-200 bg-white p-4 dark:border-border dark:bg-card"
                >
                  <h3 className="font-medium text-slate-900 dark:text-foreground">{control.title}</h3>
                  <p className="mt-1">{control.body}</p>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Evidence">
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-border dark:border-border dark:bg-card">
              {TRUST_EVIDENCE.map((item) => (
                <li key={item.title} className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium text-slate-900 dark:text-foreground">{item.title}</h3>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[item.status]}`}>
                      {STATUS_LABEL[item.status]}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{item.when}</span>
                  </div>
                  <p className="mt-1">{item.detail}</p>
                </li>
              ))}
            </ul>
            <p>
              Customers can ask for the underlying reports (restore drill, self-assessment summary and, once complete,
              the VAPT summary) at <Mail subject="Security evidence request" />.
            </p>
          </Section>

          <Section title="Backups and availability">
            <p>
              The database is backed up every day, each backup is checked for integrity, and backups are kept for 7 days.
              We test that backups restore completely. The site is served through Cloudflare for protection against
              denial-of-service attacks.
            </p>
          </Section>

          <Section id="dpa" title="Privacy and the DPDP Act">
            <p>
              We follow the Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025. For the records you keep
              about your customers, suppliers and staff, your business is the Data Fiduciary and we act as your Data
              Processor. A Data Processing Agreement covering our security measures, sub-processors, breach notification
              (within 24 hours) and deletion on exit is available: request it at <Mail subject="Data Processing Agreement" />.
            </p>
            <p>
              Our{' '}
              <Link to="/privacy" className="text-primary underline">
                Privacy Policy
              </Link>{' '}
              lists every service provider that processes data for us.
            </p>
          </Section>

          <Section id="disclosure" title="Report a vulnerability">
            <p>
              If you think you have found a security problem, email <Mail subject="Security vulnerability report" /> with
              the steps to reproduce it. Please do not include real customer data, and give us a reasonable time to fix it
              before telling others. We acknowledge reports within a few working days and will credit you if you wish.
              Our contact details are also published at{' '}
              <a href="/.well-known/security.txt" className="text-primary underline">
                /.well-known/security.txt
              </a>
              .
            </p>
          </Section>

          <Section title="Security questionnaires">
            <p>
              Need a vendor security questionnaire completed? Send it to <Mail subject="Security questionnaire" />.
            </p>
          </Section>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
