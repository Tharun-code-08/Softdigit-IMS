# Terms of Service: DRAFT for the 2027 plans

Status: DRAFT for the owner and their CA or lawyer. Not legal advice and not yet published. It replaces `apps/web/src/pages/TermsOfServicePage.tsx` (effective 25 July 2026). Sections 1 to 12 keep the order, the tone and every unaffected sentence of the current page. Text that is unchanged is plain. Every sentence that is a **new commitment or a legal choice** carries **[CONFIRM]** so it can be found. `{PRODUCT}` is SoftdigitIMS and `{COMPANY}` is Softdigit Consulting (the page reads them from `BRAND`).

Effective date: **[DATE: set when published; at least 14 days after notice to existing users, see section 11]**

## Open items that need a human decision

1. **Seller identity [OWNER]**: legal name `[LEGAL NAME]`, registered address `[REGISTERED ADDRESS]`, state `[STATE]` and GSTIN `[GSTIN]`. The code defaults to the trading name "Softdigit Consulting" and the address "Bangalore, Karnataka, India" when the environment variables are not set; do not publish those defaults as a legal identity.
2. **SAC code [CA]**: the service code printed on invoices (the code defaults to 998431). Confirm, and confirm the GST rate (18%) and the place-of-supply treatment.
3. **Governing law and courts [OWNER + LAWYER]**: the current page names the courts in Chennai, Tamil Nadu. The code's default seller address is in Karnataka. Confirm which is right, or that they are meant to differ.
4. **Liability cap [LAWYER]**: the current cap is "the fees paid by you in the three months preceding the claim". With **yearly-only billing** that sum can be zero for most of the year. Section 9 proposes the fees paid in the 12 months before the claim. Confirm the wording and any carve-outs (confidentiality, data breach, fraud).
5. **Deletion after 12 months [OWNER + LAWYER + developer]**: this reverses the current Cancellation and Privacy pages, which say business data is kept for the statutory periods. Section 6.2 places the duty to keep statutory records on the customer and says what Softdigit keeps. **Blocker in code**: deleting a workspace deletes Softdigit's own invoices and credit notes for that customer (database cascade). Do not publish the clause until deletion archives them first.
6. **Trial grace [OWNER]**: the code gives a paid plan 3 days of grace and gives an ended trial **none** (read-only at once). Section 6.2 says so. If you want 3 days for trials, the code must change.
7. **Deletion warnings for trials [OWNER + developer]**: the two warning emails are sent only for paid plans. A trial that is never paid for gets none, but the clause promises two warnings. Either the code adds them or the clause says paid plans only.
8. **Fair use [OWNER]**: no published number for documents, storage or API use. Section 4.5 states that and reserves the right to ask a customer to change use. Confirm you want it that way.
9. **Refund wording [OWNER + CA]**: kept as the current rule (pro rata within 7 days of a yearly payment, with minimal use, at our discretion) plus a credit note and the end of the paid period. Confirm the GST on a refund. (In code, a refund is made by hand in Razorpay and a credit note is a manual step.)
10. **Existing monthly subscribers**: section 4.10 carries them to their next renewal. Confirm the dates and the notice already given.
11. **Support promises** (section 8.2) are the table in the brief. Confirm the hours and the first-reply times are staffed.
12. **Things never to promise anywhere**: dedicated deployment, single sign-on, an uptime figure or SLA, "priority support" as an undefined phrase. This draft contains none of them. The Enterprise card on the pricing page says "Dedicated onboarding"; confirm that cannot be read as dedicated deployment.

---

# Terms of Service

Effective date: [DATE]

## 1. Acceptance

By creating an account or using {PRODUCT} (the "Service"), you agree to these Terms on behalf of yourself and the organisation you represent. If you do not agree, do not use the Service.

## 2. Service description

{PRODUCT} is a cloud-based inventory and procurement ERP platform provided by {COMPANY}. Features available to you depend on your subscription plan and are subject to change with reasonable notice. The Service is hosted in India (Amazon Web Services, Mumbai). **[CONFIRM]**

The Service is provided by **[LEGAL NAME]**, trading as {COMPANY}, **[REGISTERED ADDRESS]**, GSTIN **[GSTIN]** ("we", "us"). **[CONFIRM]**

## 3. Accounts and access

You are responsible for maintaining the security of your account credentials and for all activity that occurs under your account. You must notify us immediately of any unauthorised access. We recommend enabling multi-factor authentication.

Each subscription is issued to a single organisation. You may not share credentials or resell access to the platform.

## 4. Subscriptions and billing

### 4.1 Plans and prices

The plans are Trial, Starter and Growth, and Enterprise by separate written agreement. The prices, limits and features of each are shown on our pricing page at the time you subscribe. **[CONFIRM]**

| Plan | Price for 12 months (before GST) | GST at 18% | You pay |
|---|---|---|---|
| Starter | ₹30,000 | ₹5,400 | ₹35,400 |
| Growth | ₹60,000 | ₹10,800 | ₹70,800 |

**[CONFIRM]** All prices are in Indian Rupees (INR) and are for a period of 12 months. Subscriptions are billed yearly only; we do not offer monthly billing on these plans. **[CONFIRM]** Payments are processed by Razorpay. All charges are exclusive of applicable taxes, and GST is added at the rate in force (currently 18%). **[CONFIRM]**

### 4.2 GST invoice and billing details

We issue a GST tax invoice for every payment. **[CONFIRM]** You can enter your legal name, GSTIN, state, address and a billing contact email at checkout; the GSTIN is checked for validity. The invoice shows CGST and SGST when your state is the same as ours, and IGST otherwise; the total you pay is the same either way. If you give no GSTIN, we issue a normal invoice. **[CONFIRM]** You are responsible for the accuracy of the details you give; we cannot change a GST invoice after it is issued except by a credit note and a new invoice, as the law permits. **[CONFIRM]**

### 4.3 Trial

Trial periods are 15 days and do not require a payment method. **[CONFIRM]** A trial includes the features of Starter, except the workspace email address on our domain and sending documents from a WhatsApp Business number, with smaller limits: 2 users, 1 shop, 500 products and 1 integration; and up to 100 invoices, counter bills and credit notes, 100 supplier bills, 100 payments, 100 sales orders, 100 purchase orders, 50 journal entries, 1 bank account and 1 fiscal year. **[CONFIRM]** At the end of the trial your workspace becomes read-only (section 6.2) until a paid plan is activated.

### 4.4 Limits and what they count

Each plan has these limits **[CONFIRM]**:

| | Trial | Starter | Growth |
|---|---|---|---|
| Users | 2 | 3 | 6 |
| Shops | 1 | 3 | 10 |
| Products (SKUs) | 500 | 10,000 | 50,000 |
| Integrations | 1 | 1 | 3 |

For these limits **[CONFIRM]**:
- a **user** is a named person with an active sign-in to your workspace, including the owner and administrators; people who have been removed or suspended do not count;
- a **shop** is any stock location: a branch, a counter outlet or a warehouse;
- a **product** (SKU) is one active product; a variant is its own product, and the number of shops that stock a product does not multiply it;
- an **integration** is one connected outside account.

If you reach a limit you cannot add more of that item until you free some up or move to a higher plan. Existing data is never deleted because of a limit or a change of plan. **[CONFIRM]**

### 4.5 Fair use

Documents, storage and API use have no published limit. They are covered by a fair-use rule: you may use the Service as a normal business of your size would, and we may contact you and ask you to change your use, or agree an Enterprise plan with you, if your use is far beyond that or harms other customers. **[CONFIRM]**

### 4.6 Changing plan

- **Upgrade (Starter to Growth)** starts at once. You are credited for the unused part of what you paid for your current period, and GST is charged on what remains. The credit is the price you paid before GST, multiplied by the unused time and divided by the length of the period; bonus months are part of the period. **[CONFIRM]**
- **Renewal** before your plan ends starts the new 12 months when the current period ends. **[CONFIRM]**
- **Downgrade (Growth to Starter)** starts only at your next renewal, and only if your users, shops, products and integrations fit the lower plan when you order it. **[CONFIRM]** Only one plan change can be scheduled at a time. **[CONFIRM]**
- Nothing is ever deleted by a plan change. **[CONFIRM]**

### 4.7 No automatic renewal

Payments are one-off. Your plan does not renew by itself and we do not charge you again unless you place an order. We send reminders before your plan ends (for a yearly plan, about 30, 15, 7, 3 and 1 days before, and on the last day). **[CONFIRM]**

### 4.8 Offers and coupons

One promotion applies to an order; a coupon and another discount are not combined. **[CONFIRM]** A coupon works once for each workspace and only on the plans, billing period and dates it names. **[CONFIRM]** Launch offer: 12 months plus 2 free months for the first 20 paying customers while uses remain, or until 31 January 2027, whichever comes first. **[CONFIRM]** The free months are added to the end of your paid period and do not change the price.

### 4.9 Customers outside India

Checkout is in rupees and charges Indian GST. We do not sell through checkout to buyers outside India; please contact us. **[CONFIRM]**

### 4.10 Price changes and existing customers

We reserve the right to change pricing with 30 days' prior notice to existing subscribers. **[CONFIRM: this repeats the current sentence; the 2027 change itself is covered below.]**

Customers who are paying under the earlier plans (Pro and Plus) keep the period they have paid for, are given at least 30 days' notice before the 2027 plans and prices apply to them, and receive 50% off their first yearly payment under the 2027 prices. **[CONFIRM]** Customers on an earlier monthly plan keep that plan until the end of the month they have paid for; when they renew, a yearly plan is the only option. **[CONFIRM]**

### 4.11 Enterprise

Enterprise is a separate written agreement between you and us that sets your yearly price and your limits (users, shops, products, integrations) and any other terms, including reply times. Where that agreement differs from these Terms, the agreement applies to the points it covers. **[CONFIRM]**

## 5. Cancellation and refunds

You may cancel your subscription at any time. See our [Cancellation & Refund Policy](/cancellation) for full details on access after cancellation and eligibility for refunds. A refund approved under that policy is made against the payment, we issue a credit note for it, and your paid period ends. **[CONFIRM]**

## 6. Your data

### 6.1 Ownership and use

You retain ownership of all data you enter into the platform. We process it only to provide the Service and as described in our [Privacy Policy](/privacy). We will not access your business data except to provide support at your request or to investigate security incidents.

You are responsible for ensuring your use of the platform complies with applicable laws, including GST filing obligations and data protection requirements. **You are also responsible for keeping the records the law requires you to keep (for example GST and company records) and for exporting them from the Service before your workspace is deleted under section 6.2.** **[CONFIRM]**

### 6.2 When a plan or trial ends

- **Grace.** When a paid plan ends you have 3 more days to renew with no change. A trial has no grace period: it becomes read-only when it ends. **[CONFIRM]**
- **Read-only.** After that your workspace is read-only until you renew: you can still sign in, view everything and export your data, but you cannot create or change records. **[CONFIRM]**
- **Renewing.** If you renew, everything is back as you left it. **[CONFIRM]**
- **Deletion.** If you do not renew, we delete your workspace and its data 12 months after your plan or trial ended. Before that we send you two warning emails, at about 11 months and about 11 and a half months. We delete earlier if you ask us in writing. **[CONFIRM]**
- **What we keep.** We keep our own tax and billing records for as long as the law requires us to: our invoices and credit notes to you, and the billing details on them (legal name, GSTIN, state, address). **[CONFIRM]**
- Data in our backups is removed as the backups expire. **[CONFIRM]**

## 7. Acceptable use

You agree not to:

- Use the Service for any unlawful purpose.
- Attempt to gain unauthorised access to the platform or other users' data.
- Interfere with the availability or integrity of the Service.
- Reverse-engineer, copy, or create derivative products based on the Service.
- Use automated tools to scrape or bulk-download data from the platform.
- Use the Service beyond the fair-use rule in section 4.5. **[CONFIRM]**

## 8. Service availability and support

### 8.1 Availability

We target high availability but do not guarantee uninterrupted service. Planned maintenance will be communicated in advance where possible. We are not liable for losses resulting from downtime beyond our reasonable control. (We do not publish an uptime figure and this section is not a service-level agreement.)

### 8.2 Support

Support is available Monday to Saturday, 10 am to 7 pm India time, by email and WhatsApp. **[CONFIRM]** We aim to give a first reply within 1 working day on Starter and within 4 working hours on Growth; for Enterprise it is agreed in writing. **[CONFIRM]** Setup guidance is included. Starter includes 1 remote training session and Growth includes 2. Moving your existing data into the Service (data migration) is a paid service. **[CONFIRM]**

## 9. Limitation of liability

To the maximum extent permitted by Indian law, {COMPANY}'s aggregate liability for any claim arising from use of the Service is limited to the fees paid by you in the **12 months** preceding the claim. **[CONFIRM: the current page says three months, which does not work with yearly billing]** We are not liable for indirect, incidental, or consequential damages. **[CONFIRM: any exclusions the lawyer wants, for example fraud or wilful misconduct]**

## 10. Governing law

These Terms are governed by the laws of India. Disputes shall be subject to the exclusive jurisdiction of the courts located in **Chennai, Tamil Nadu** **[CONFIRM: see open item 3]**.

## 11. Changes to these Terms

We may update these Terms and will notify registered users by email at least 14 days before material changes take effect. Continued use of the Service after the effective date constitutes acceptance of the updated Terms. Changes to prices follow section 4.10.

## 12. Contact

For questions about these Terms, contact [office@softdigitconsulting.com](mailto:office@softdigitconsulting.com).

See also: [Privacy Policy](/privacy) · [Cancellation & Refund Policy](/cancellation)
