import { Link } from 'react-router-dom';
import { BRAND } from '@/lib/brand';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';

const EFFECTIVE_DATE = '1 February 2027';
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
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Effective date: {EFFECTIVE_DATE}</p>

          <Section title="1. Who we are">
            <p>
              {BRAND.productName} is a cloud-based inventory and procurement management platform
              operated by {BRAND.companyName} ("we", "us", or "our"), registered in India. This
              policy covers our website, desktop app and phone app. It explains what personal data
              we collect, how we use it, and your rights in relation to it.
            </p>
            <p>
              {BRAND.productName} is a tool for businesses. It is meant for people aged 18 or over,
              and is not made for or aimed at children.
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
              number, and billing address provided during signup or settings updates. If you sign in
              with Google, we receive your name, email address and profile picture from Google. We
              also keep your answers to the questions at sign-up, such as your job role, the size of
              your business and how you heard about us.
            </p>
            <p>
              <strong>Business data:</strong> inventory records, purchase orders, sales orders,
              invoices, supplier and customer information, and other documents you create within the
              platform.
            </p>
            <p>
              <strong>Usage data:</strong> log data including IP address, browser or app type, the
              pages you visit on our website, the requests our apps make to our servers, and actions
              performed, used for security and product improvement. The addresses we log can include
              words you search for.
            </p>
            <p>
              <strong>Payment data:</strong> we do not store the card or bank details you use to pay
              for your plan. Those payments are processed by Razorpay under their own privacy
              policy. We retain transaction IDs and plan history.
            </p>
            <p>
              <strong>Staff data:</strong> if a business uses Employees and Payroll, it stores details
              of its staff here: contact details, date of birth, job details, salary and payslips, and
              bank account and identity document numbers. The business decides what it enters. Bank
              account and identity document numbers are kept encrypted and are shown in full only on
              request, which is recorded.
            </p>
          </Section>

          <Section title="3. The SoftdigitIMS phone app">
            <ul className="ml-4 list-disc space-y-1">
              <li>
                <strong>Device details:</strong> an ID the app creates for your phone, the phone's
                name, its Android version and the app version. We use them to keep you signed in, to
                show you where you are signed in and to protect your account.
              </li>
              <li>
                <strong>Notifications:</strong> if you allow them, a push token for your phone.
                Notifications reach you through Expo's and Google's push services.
              </li>
              <li>
                <strong>Camera and photos:</strong> used only when you choose to, to scan a barcode or
                to attach a photo, such as of a bill or of returned goods. Barcodes are read on your
                phone. What you attach is uploaded to your workspace.
              </li>
              <li>
                <strong>Fingerprint, face or screen lock:</strong> your phone checks these itself. We
                never receive them.
              </li>
              <li>
                <strong>Moving to a new phone:</strong> newer versions of the app keep you signed in
                when you move to a new Android phone. A key for this lies with Google Play services,
                and encrypted in your Google backup if you use one. It carries your account ID, not
                your name or email address. Signing out ends it.
              </li>
              <li>
                <strong>Parts made by Google and Expo:</strong> the app's barcode scanner and
                notifications use Google's components, and its updates use Expo's. These send their
                makers an ID for your installation of the app. Google also receives details such as
                the phone's make, model and Android version, the app version, measures of speed and
                use, and error codes. When the app checks for an update, Expo also receives update
                IDs, the last error met on starting and your IP address.
              </li>
              <li>
                <strong>Crash reports:</strong> when the app or our servers fail, a report of what
                failed may be sent to our error reporting service (Sentry). It can carry the phone
                model and app version, your account ID, your phone's name, your IP address and the
                address asked for, which can include words you searched for. Reports are set up to
                leave out what you type into forms, but can hold technical details from that moment.
              </li>
              <li>The SoftdigitIMS phone app does not read your contacts, messages or location, and does not record sound.</li>
            </ul>
          </Section>

          <Section title="4. How we use your data">
            <p>We use your data to:</p>
            <ul className="ml-4 list-disc space-y-1">
              <li>Provide, maintain, and improve the {BRAND.productName} platform.</li>
              <li>Send codes and transactional messages (sign-in codes, invoice notifications, subscription updates).</li>
              <li>Process and verify subscription payments via Razorpay.</li>
              <li>Respond to support requests and enforce our terms.</li>
              <li>
                Detect and prevent fraud, unauthorised access, and security incidents.
              </li>
              <li>
                Send lifecycle emails about your trial or subscription (you may opt out of marketing
                at any time via the unsubscribe link or the marketing opt-out in your account
                settings).
              </li>
            </ul>
            <p>We do not sell your personal data to third parties.</p>
          </Section>

          <Section title="5. AI features">
            <p>
              What you type or say to the assistant or to support chat, the records needed to answer
              you, and photos or bills you give it to read are sent to the AI model providers we use
              for this. Photos and bills are read by models run inside Amazon Web Services. The text
              read from them can then be sent to the provider that answers chat. A provider that
              answers chat may process the text outside India. If you do not want your workspace to
              use the assistant, ask us and we will switch it off.
            </p>
          </Section>

          <Section title="6. Who we share data with">
            <p>We share data only with the service providers needed to run the platform:</p>
            <ul className="ml-4 list-disc space-y-1">
              <li>Amazon Web Services: hosting and files in India (Mumbai), email, text message codes and AI models.</li>
              <li>Razorpay: subscription payments.</li>
              <li>Meta: WhatsApp messages, if you use WhatsApp with {BRAND.productName}.</li>
              <li>Google: sign-in with Google, phone notifications, the phone app's barcode scanner, and website analytics if you allow it.</li>
              <li>Expo: phone notifications and app updates.</li>
              <li>Cloudflare: checking that a person, not a robot, sends a public form.</li>
              <li>Sentry: error and crash reports.</li>
              <li>AI model providers: the assistant, as described above.</li>
              <li>
                Government e-invoicing and e-way bill services through our GST Suvidha Provider (an
                e-way bill includes details such as the vehicle number and transporter), and any
                other service you connect yourself, when you use them.
              </li>
            </ul>
            <p>We require these providers to protect the data they handle for us.</p>
          </Section>

          <Section title="7. How long we keep data">
            <p>
              We retain account and business data for the duration of your subscription and for as
              long as required by applicable Indian law. Under the CGST Act (Section 36), GST-related
              records must be retained for 72 months from the due date of the annual return for the
              relevant year. Under the Companies Act 2013, financial books and records must be
              retained for eight years from the end of the financial year to which they relate.
            </p>
            <p>
              If a paid plan is not renewed for 12 months, we may delete the workspace and its data after
              two email warnings, except the records the law requires us to keep.
              The warnings go about a month and about two weeks before. Export a copy of anything you
              want to have before then; you can sign in and export while the workspace is read-only.
            </p>
            <p>
              Photos you give the assistant to read on our website or in our apps are kept privately,
              normally for 30 days, and then deleted; the text read from them is kept. Photos and files
              sent on WhatsApp are also kept in the business&rsquo;s WhatsApp inbox, as part of its
              records, without that time limit. Chats with the assistant are kept until you delete them
              or your account is deleted. You can delete a chat held on our website or in our apps
              yourself, which also deletes the photos sent in it and what was read from them. The
              messages of a closed support chat are deleted, normally 365 days after the last one.
            </p>
          </Section>

          <Section title="8. Deleting your account">
            <p>
              You can ask us to delete your account in the phone app, or on our{' '}
              <Link to="/delete-account" className="text-primary underline">
                delete your account
              </Link>{' '}
              page. Your sign-in, name, email address and mobile number are erased within 30 days. If
              you are the only owner of a business, its workspace is closed and the logins of people
              who work only there are erased too.
            </p>
            <p>
              Business records stay with the business. Where they show who did something, you appear
              as a deleted user; the activity log of a business is kept as it was written and can still
              hold your name or email address. GST records are kept for 72 months and company books for
              8 years, as the law requires. An employee record your employer holds stays with your
              employer. If you used a free trial, we remember the number or Google account it was given
              to, so it is not given twice.
            </p>
            <p>
              Your messages in chats with the assistant are erased with your account. Photos you gave
              it on our website or in our apps are deleted when their time above ends, and the text
              read from them stays; to remove both sooner, delete the chat there before you ask for
              your account to be deleted. Photos and files sent on WhatsApp stay in the
              business&rsquo;s WhatsApp inbox. Support chats are kept as described above. The record
              that you accepted our terms, with the IP address and the browser or app used, is also
              kept.
            </p>
          </Section>

          <Section title="9. Security">
            <p>
              Data is stored encrypted at rest. Access is governed by role-based permissions and
              multi-factor authentication is available for all accounts. We maintain daily database
              backups with verified restore capability.
            </p>
            <p>
              Data travels between our website or apps and our servers over encrypted (HTTPS)
              connections.
            </p>
          </Section>

          <Section title="10. Cookies">
            <p>
              We use session cookies required for authentication and, with your consent, analytics
              cookies (Google Analytics) to understand product usage on our website. The desktop app
              and phone app do not use Google Analytics. You can manage cookie preferences at any time
              via the Cookie Preferences link in the footer.
            </p>
          </Section>

          <Section title="11. Your rights">
            <p>
              You have the right to access, correct, or delete your personal data, and to withdraw
              consent for marketing communications. Use the{' '}
              <Link to="/delete-account" className="text-primary underline">
                delete your account
              </Link>{' '}
              page or write to{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">
                {CONTACT_EMAIL}
              </a>
              . We will respond within 30 days.
            </p>
          </Section>

          <Section title="12. Changes to this policy">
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
