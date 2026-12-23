# Privacy Policy: DRAFT for the 2027 plans

Status: DRAFT for the owner and their CA or lawyer. Not legal advice and not yet published. It replaces `apps/web/src/pages/PrivacyPolicyPage.tsx` (effective 25 July 2026). The sections and every unaffected sentence of the current page are kept. Every sentence that is a **new commitment or a legal choice** carries **[CONFIRM]**. Every statement that could **not be verified in code** carries **[CHECK]**. `{PRODUCT}` is SoftdigitIMS and `{COMPANY}` is Softdigit Consulting.

Effective date: **[DATE: set when published]**

How the new statements were checked: the Talk-to-us form (`apps/api/src/modules/platform-leads`: `dto/sales-lead.dto.ts`, `sales-leads.service.ts`, `public-leads.controller.ts`, `lead-retention.ts`, the `SalesLead` model), the acknowledgement email (`common/mail/platform/sales-lead.template.ts`), Turnstile (`common/security/turnstile.ts`), the WhatsApp link (`apps/web/src/lib/talk-to-us.ts`), billing details (`modules/billing/billing-details.ts`, `modules/subscription-lifecycle/subscription-invoice.service.ts`) and the deletion warnings (`subscription-lifecycle/lifecycle-rules.constants.ts`).

## Open items that need a human decision

1. **Data controller identity [OWNER]**: legal name `[LEGAL NAME]`, address `[REGISTERED ADDRESS]`, and the grievance contact name and email `[GRIEVANCE OFFICER]` if your lawyer wants one named (the Digital Personal Data Protection Act and the IT Rules ask for a contact for complaints). The current page names only the support email.
2. **12-month deletion vs the old statutory-retention paragraph [OWNER + LAWYER]**: the current page says "we do not delete business data before the expiry of these mandatory retention periods" (72 months, eight years). The 2027 plan deletes the workspace 12 months after the end. The draft puts the duty to keep statutory records on the customer and says Softdigit keeps its own invoices and billing details. Confirm.
3. **Blocker in code**: deleting a workspace also deletes Softdigit's own invoices and credit notes for it (database cascade). The statement that we keep billing records as our tax records is not true until deletion archives them first.
4. **Lead data is stored in more than one place [OWNER + developer]**: the lead row and its notes are deleted after 24 months, but each new lead also creates a **notification** for platform staff and an **email** to them with the name, phone, email, city and message. [CHECK] nothing in code deletes platform notifications, so that copy stays after the lead is deleted; the email copy follows the platform mail retention (180 days by default, `SYSTEM_EMAIL_RETENTION_DAYS`). Either add deletion of the notification or change the wording.
5. **When the 24 months start [OWNER]**: the code deletes a lead that is not "won" when its creation date is more than 24 months old, whatever has happened since (a lead that was "quoted" 23 months in is deleted a month later). A won lead is never deleted by that job. The draft says so. Decide whether won leads should be kept for ever (they become customers; their account data is covered elsewhere).
6. **Trial workspaces get no deletion warning in code**; the two warning emails are for paid plans only. See section 5.
7. **Sub-processor list [OWNER]**: the current page names Zoho for transactional email. The code now sends product mail through Amazon SES (Mumbai); Zoho keeps only the office inbox and the replies. The draft updates the list. Confirm the full list, in particular analytics, Google sign-in and any support-chat provider.
8. **Sales WhatsApp number [CHECK]**: the click-to-chat link opens WhatsApp with a prepared message; nothing goes through our server. How our team stores and answers those chats (WhatsApp Business app or phone) is not visible in code.
9. **The existing security sentences** (encrypted at rest, daily backups with verified restore, multi-factor authentication) are kept unchanged; they were not re-verified here. [CHECK]
10. **Children, cross-border transfer, the DPDP Act rights (correction, erasure, nomination)**: not changed here. The lawyer should decide whether the page needs more.

---

# Privacy Policy

Effective date: [DATE]

## 1. Who we are

{PRODUCT} is a cloud-based inventory and procurement management platform operated by {COMPANY} ("we", "us", or "our"), registered in India. **[CONFIRM: legal name `[LEGAL NAME]`, address `[REGISTERED ADDRESS]`]** This policy explains what personal data we collect, how we use it, and your rights in relation to it.

For questions, contact us at [office@softdigitconsulting.com](mailto:office@softdigitconsulting.com). **[CONFIRM: grievance contact `[GRIEVANCE OFFICER]`]**

## 2. Data we collect

**Account data:** name, email address, business name, GST number, phone number, and billing address provided during signup or settings updates.

**Billing details for GST invoices:** when you pay, you can give your legal name, GSTIN, state, address and a billing contact email. We check the GSTIN's format and check digit, and take your state from it. We keep them on your workspace and print them on your GST invoices and credit notes. The billing contact email receives copies of invoices, renewal reminders and billing notices. **[CONFIRM]**

**Business data:** inventory records, purchase orders, sales orders, invoices, supplier and customer information, and other documents you create within the platform.

**Usage data:** log data including IP address, browser type, pages visited, and actions performed, used for security and product improvement.

**Payment data:** we do not store the card or bank details you use to pay for your plan. Those payments are processed by Razorpay under their own privacy policy. We retain transaction IDs, amounts, plan history, and the invoices and credit notes we issue.

**Staff data:** if a business uses Employees and Payroll, it stores details of its staff here: contact details, date of birth, job details, salary and payslips, and bank account and identity document numbers. The business decides what it enters. Bank account and identity document numbers are kept encrypted and are shown in full only on request, which is recorded. **[CONFIRM]**

**Talk to us form:** when you use the "Talk to us" form on our website or pricing page, we collect your name, business name, phone number, email address and, if you choose to give them, your city, type of business, number of shops, number of users, the software you use today, a message, and your preferred time for a call. We also record which button you used to open the form (for example the Enterprise pricing card or the demo button), the time, and the status of your request. We do not store your IP address with the request. **[CONFIRM]**

## 3. How we use your data

We use your data to:

- Provide, maintain, and improve the {PRODUCT} platform.
- Send transactional emails (OTPs, invoice notifications, subscription updates).
- Process and verify subscription payments via Razorpay, and issue GST invoices and credit notes. **[CONFIRM]**
- Respond to support requests and enforce our terms.
- Detect and prevent fraud, unauthorised access, and security incidents.
- Send lifecycle emails about your trial or subscription (you may opt out at any time via the unsubscribe link or the marketing opt-out in your account settings). Reminders about your plan ending, a failed payment, a price change and the deletion of your data are billing messages and are sent whatever your marketing choice. **[CONFIRM]**
- Answer a Talk to us request: we use the form data only to contact you about your request (a demo, Enterprise pricing or a question), to understand your business and to quote. **[CONFIRM]**

We do not sell your personal data to third parties.

### 3.1 The Talk to us form in detail **[CONFIRM: whole section]**

- **Who sees it.** Our platform staff, in our internal administration tool (the Control Center). Each new request also creates an internal notification and an email to our platform team that contains the name, phone, email, city and message. Our staff can add notes, set a status (new, contacted, demo booked, quoted, won, lost), an owner and a follow-up date. **[CHECK: who exactly is on the platform team list]**
- **Acknowledgement.** We send an email to the address you gave, to say we have your request and that someone will contact you within one working day (Monday to Saturday, 10 am to 7 pm India time). It is sent only when our mail system is configured. **[CHECK: the sentence "only when configured" is a technical fact and need not be on the page]**
- **Bot protection.** The form uses Cloudflare Turnstile to tell people from bots. When you open the form, Cloudflare's widget runs in your browser and may use your IP address and browser signals under Cloudflare's own privacy policy; our server then asks Cloudflare whether the check passed and receives only the result. We also limit how often a form can be sent and use a hidden field that real visitors never see. **[CHECK: Turnstile is skipped when the secret key is not set in a server; confirm it is set in production]**
- **WhatsApp click-to-chat.** Where our website shows a WhatsApp button, it opens a chat with our sales number in WhatsApp, with a prepared message ("Hi, I would like to know more about SoftdigitIMS"). Nothing is sent to us from our website: you send the message yourself, and WhatsApp (Meta) handles it under Meta's own privacy policy. We see your phone number and what you write to us. **[CHECK: how the sales number is run and where those chats are stored]**
- **How long.** We delete a Talk to us request, and the notes we added to it, **24 months after you sent it**, unless it became a customer (a "won" request), whatever its status in between. **[CONFIRM: 24 months from the creation date; "won" requests are not deleted by this rule]** **[CHECK: the internal notification and email about your request are not covered by that deletion in code; see open item 4]**

## 4. Data sharing

We share your data only with service providers necessary to operate the platform: Razorpay (payments), Amazon Web Services (our hosting in Mumbai, India, and the Amazon SES email service that sends our emails), Zoho (our office email inbox and the replies you send us), Cloudflare (Turnstile bot protection on public forms), Meta (WhatsApp, when you use a WhatsApp button, and when you or a customer of yours use the WhatsApp document feature), and analytics tools operating under data processing agreements. We require all sub-processors to maintain equivalent security and confidentiality standards. **[CONFIRM: the full list; current text named Zoho for transactional email, which is out of date]**

Your Talk to us request is not shared with anyone outside our company except the providers above that carry the messages. **[CONFIRM]**

## 5. Data retention

We retain account and business data for the duration of your subscription. **[CONFIRM: replaces the current paragraph about statutory retention]**

**When your plan or trial ends.** Your workspace becomes read-only (3 days after a paid plan ends; at once for a trial) and you can still sign in, view and export your data. If you do not renew, we delete your workspace and its data **12 months after the end**. Before that we send you two warning emails, at about 11 months and about 11 and a half months. We delete earlier if you ask us in writing. **[CONFIRM]** **[CHECK: in code the two warnings go to paid plans only; a trial gets none]**

**Records the law requires you to keep.** Indian law such as the CGST Act (Section 36, GST records for 72 months from the due date of the annual return) and the Companies Act 2013 (financial records for eight years) requires **you** to keep your own business and tax records. Export what you need before your workspace is deleted. **[CONFIRM: customer holds the statutory duty for the data in their workspace; confirm with the lawyer and the CA]**

**What we keep.** We keep our own tax and billing records for as long as the law requires us to: the invoices and credit notes we issued to you and the billing details on them (legal name, GSTIN, state, address). **[CONFIRM: period `[N] months`, set by the CA]** **[CHECK: not true in code until deletion keeps the invoices; see open item 3]**

**Talk to us requests** are deleted after 24 months as described in section 3.1. **[CONFIRM]**

Copies of your data in our backups are removed as the backups expire. **[CONFIRM]**

You may request deletion of personal account data (name, contact details) that is not part of a record we must keep by contacting us. We will comply where legally permissible.

## 6. Security

Data is stored encrypted at rest. Access is governed by role-based permissions and multi-factor authentication is available for all accounts. We maintain daily database backups with verified restore capability. Our servers and your data are hosted in India (Amazon Web Services, Mumbai). **[CONFIRM: hosted in India; the earlier sentences are unchanged. CHECK: they were not re-verified]**

## 7. Cookies

We use session cookies required for authentication and, with your consent, analytics cookies (Google Analytics) to understand product usage. You can manage cookie preferences at any time via the Cookie Preferences link in the footer. The Turnstile widget on public forms may set its own technical cookie or storage to check that you are not a bot. **[CHECK: whether the widget sets a cookie in the settings we use]**

## 8. Your rights

You have the right to access, correct, or delete your personal data, and to withdraw consent for marketing communications. Submit requests to [office@softdigitconsulting.com](mailto:office@softdigitconsulting.com). We will respond within 30 days. This includes asking us to delete your Talk to us request earlier than 24 months. **[CONFIRM]**

## 9. Changes to this policy

We may update this policy from time to time. We will notify registered users by email of material changes at least 14 days before they take effect.

See also: [Terms of Service](/terms) · [Cancellation & Refund Policy](/cancellation)
