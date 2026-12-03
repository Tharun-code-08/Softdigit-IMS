import { Link } from 'react-router-dom';
import { BRAND } from '@/lib/brand';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';

// Registered users are told about material changes 14 days ahead (section 11), so a new version is
// published before it takes effect.
const EFFECTIVE_DATE = '17 December 2026';
const PUBLISHED_DATE = '3 December 2026';
const CONTACT_EMAIL = 'office@softdigitconsulting.com';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-foreground">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{children}</div>
    </section>
  );
}

export function PrivacyPolicyPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-muted/40 dark:text-foreground">
      <MarketingHeader />
      <main className="flex-1">
        <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Legal</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl dark:text-foreground">
            Privacy Policy
          </h1>
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            Effective date: {EFFECTIVE_DATE} (published {PUBLISHED_DATE})
          </p>

          <Section title="1. Who we are">
            <p>
              {BRAND.productName} is a cloud-based inventory and procurement management platform
              operated by {BRAND.companyName} ("we", "us", or "our"), registered in India. This
              policy explains what personal data we collect, how we use it, and your rights in
              relation to it, as required by the Digital Personal Data Protection Act, 2023 and the
              Digital Personal Data Protection Rules, 2025 ("DPDP law").
            </p>
            <p>
              <strong>Our two roles.</strong> For your account (the people who sign up and use{' '}
              {BRAND.productName}) we are the <em>Data Fiduciary</em>: we decide why and how that data
              is used. For the records your business keeps in {BRAND.productName} about its own
              customers, suppliers and staff, your business is the Data Fiduciary and we are its{' '}
              <em>Data Processor</em>: we process that data only on your business's instructions, to
              provide the service, under our{' '}
              <Link to="/security#dpa" className="text-primary underline">
                Data Processing Agreement
              </Link>
              . Requests from those people should go to the business that holds their records; we
              will help that business answer them.
            </p>
            <p>
              For questions, contact us at{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </Section>

          <Section title="2. Data we collect">
            <p>
              <strong>Account data:</strong> name, email address, business name, GST number, phone
              number, and billing address provided during signup or settings updates.
            </p>
            <p>
              <strong>Business data:</strong> inventory records, purchase orders, sales orders,
              invoices, supplier and customer information, and other documents you create within the
              platform.
            </p>
            <p>
              <strong>Usage data:</strong> log data including IP address, browser type, pages
              visited, and actions performed, used for security and product improvement.
            </p>
            <p>
              <strong>Payment data:</strong> we do not store card or bank details. Payments are
              processed by Razorpay under their own privacy policy. We retain transaction IDs and
              plan history.
            </p>
          </Section>

          <Section title="3. How we use your data">
            <p>We use your data to:</p>
            <ul className="ml-4 list-disc space-y-1">
              <li>Provide, maintain, and improve the {BRAND.productName} platform.</li>
              <li>Send transactional emails (OTPs, invoice notifications, subscription updates).</li>
              <li>Process and verify subscription payments via Razorpay.</li>
              <li>Respond to support requests and enforce our terms.</li>
              <li>
                Detect and prevent fraud, unauthorised access, and security incidents.
              </li>
              <li>
                Send lifecycle emails about your trial or subscription (you may opt out at any time
                via the unsubscribe link or the marketing opt-out in your account settings).
              </li>
            </ul>
            <p>
              We process account data to perform our contract with you and, for marketing emails and
              analytics cookies, on the basis of your consent, which you can withdraw as easily as you
              gave it. We do not sell your personal data to third parties, and we do not use the
              business records you keep in {BRAND.productName} to train AI models.
            </p>
          </Section>

          <Section title="4. Data sharing">
            <p>
              We share data only with the service providers needed to run the platform, each bound to
              protect it:
            </p>
            <ul className="ml-4 list-disc space-y-1">
              <li>Our cloud hosting provider (application servers and database).</li>
              <li>Cloudflare (content delivery, DDoS protection and bot checks on sign-in forms).</li>
              <li>Amazon Web Services, Mumbai region (delivery of transactional email).</li>
              <li>Razorpay (subscription payments).</li>
              <li>Google (Sign in with Google, if you choose it; Google Analytics, only with your consent).</li>
              <li>Sentry (error reports used to fix faults; these can contain technical details of a request).</li>
              <li>
                Anthropic (only when you use an AI feature: the text and documents you send to the
                assistant are processed to produce the answer; under its commercial terms Anthropic does not train its models on them).
              </li>
              <li>
                Integrations you connect yourself, such as Zoho Books or Google Sheets, receive the data
                you choose to sync to them.
              </li>
            </ul>
            <p>
              Some of these providers process data outside India. DPDP law allows this except to
              countries the Government of India has restricted; we will stop any transfer to such a
              country. We may also disclose data where Indian law requires it.
            </p>
          </Section>

          <Section title="5. Data retention">
            <p>
              We retain account and business data for the duration of your subscription and for as
              long as required by applicable Indian law. Under the CGST Act (Section 36), GST-related
              records must be retained for 72 months from the due date of the annual return for the
              relevant year. Under the Companies Act 2013, financial books and records must be
              retained for eight years from the end of the financial year to which they relate.
              Accordingly, we do not delete business data before the expiry of these mandatory
              retention periods, regardless of subscription status.
            </p>
            <p>
              Security logs (sign-ins, access and changes) are kept for at least one year, as DPDP law
              requires, and longer where a statutory record needs them.
            </p>
            <p>
              You may request deletion of personal account data (name, contact details) that is not
              part of a statutory financial record by contacting us. We will comply where legally
              permissible.
            </p>
          </Section>

          <Section title="6. Security">
            <p>
              Data travels over HTTPS and access is governed by role-based permissions, with each
              business's records separated at the database level. Multi-factor authentication is
              available for all accounts and required for owners, administrators and accountants.
              We take daily database backups and test that they restore. See our{' '}
              <Link to="/security" className="text-primary underline">
                Security page
              </Link>{' '}
              for details and evidence.
            </p>
            <p>
              <strong>Personal data breaches.</strong> If a breach affects your personal data, we
              will tell you without delay: what happened, the likely consequences, what we are doing
              about it and what you can do. We will also report it to the Data Protection Board of
              India within the time DPDP law sets (72 hours for the full report).
            </p>
          </Section>

          <Section title="7. Cookies">
            <p>
              We use session cookies required for authentication and, with your consent, analytics
              cookies (Google Analytics) to understand product usage. You can manage cookie
              preferences at any time via the Cookie Preferences link in the footer.
            </p>
          </Section>

          <Section title="8. Your rights">
            <p>
              Under DPDP law you have the right to: get a summary of the personal data we process
              about you and who we have shared it with; have it corrected, completed, updated or
              erased (subject to the retention periods above); withdraw consent at any time; have
              your grievances answered; and nominate someone to exercise these rights if you die or
              become unable to. Submit requests to{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">
                {CONTACT_EMAIL}
              </a>{' '}
              from the email address on your account. We will respond within 30 days.
            </p>
          </Section>

          <Section title="9. Grievance redressal">
            <p>
              Our Grievance Officer answers questions and complaints about how we handle personal
              data: write to{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">
                {CONTACT_EMAIL}
              </a>{' '}
              with the subject "Data protection grievance". We acknowledge within 7 days and resolve
              within 30 days. If you are not satisfied with our answer, you may complain to the Data
              Protection Board of India.
            </p>
          </Section>

          <Section title="10. Children">
            <p>
              {BRAND.productName} is a business service for people aged 18 and over. We do not
              knowingly collect personal data of children; if you believe a child has given us data,
              contact us and we will delete it.
            </p>
          </Section>

          <Section title="11. Changes to this policy">
            <p>
              We may update this policy from time to time. We will notify registered users by email
              of material changes at least 14 days before they take effect.
            </p>
          </Section>

          <div className="mt-10 border-t border-slate-200 pt-6 text-xs text-muted-foreground dark:border-border">
            <p>
              See also:{' '}
              <Link to="/terms" className="text-primary underline">
                Terms of Service
              </Link>{' '}
              ·{' '}
              <Link to="/cancellation" className="text-primary underline">
                Cancellation &amp; Refund Policy
              </Link>
            </p>
          </div>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
