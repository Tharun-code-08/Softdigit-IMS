# Cancellation & Refund Policy: DRAFT for the 2027 plans

Status: DRAFT for the owner and their CA or lawyer. Not legal advice and not yet published. It replaces `apps/web/src/pages/CancellationPolicyPage.tsx` (effective 25 July 2026). The headings and every unaffected sentence of the current page are kept. Every sentence that is a **new commitment or a legal choice** carries **[CONFIRM]**. `{PRODUCT}` is SoftdigitIMS.

Effective date: **[DATE: set when published]**

## Open items that need a human decision

1. **The statutory-retention paragraph is removed and replaced [OWNER + LAWYER].** The current page says that after the access period the account is read-only for 30 days, then "active access is suspended", data is "not deleted", and business data is kept for 72 months (CGST Act, section 36) and eight years (Companies Act 2013). The 2027 plan is to delete the workspace 12 months after the end. These cannot both be true. The draft puts the duty to keep statutory records on the customer (who must export them first) and says Softdigit keeps only its own invoices, credit notes and billing details. Confirm that this is acceptable and who has to keep what.
2. **Blocker in code**: deleting a workspace also deletes Softdigit's own invoices and credit notes for it (database cascade). Do not publish the "what we keep" sentence until that is fixed.
3. **Trial has no grace and no deletion warnings in code.** The code gives a paid plan 3 days of grace and an ended trial none. The two deletion warning emails go only to paid plans. The draft says what the code does; decide whether to change the code or the wording.
4. **Refund rule [OWNER + CA]**: kept as the current wording (yearly payment, within 7 days, minimal use, pro rata for unused months, at our discretion), with a credit note and the end of the paid period added. Decide: does the rule apply to an **upgrade payment** (an upgrade payment already carries credit for the earlier period), to the **free bonus months** (not refundable, as drafted), and what happens to GST on a refund (as drafted, the credit note returns GST in the same proportion).
5. **How a refund is done in practice [OWNER]**: in code the refund is made by hand in Razorpay; a credit note is issued by a developer and the paid period is ended by an admin. The 5 to 7 business day wording is Razorpay's. Decide before promising it.
6. **Self-service cancellation**: the current page says it is on the roadmap. [CHECK] whether that sentence is still true on the day of publishing.
7. **Monthly plans**: only existing customers have them; the draft carries them to their next renewal (see Terms 4.10).
8. **Disputes**: the 30-day window and the 5-business-day reply are the existing wording, unchanged.

---

# Cancellation & Refund Policy

Effective date: [DATE]

## How to cancel

To cancel your {PRODUCT} subscription, email us at [office@softdigitconsulting.com](mailto:office@softdigitconsulting.com) from the email address registered to your account. Include your organisation name. We will process your cancellation within 1 business day and send a confirmation.

Self-service cancellation in the account settings is on our roadmap and will be available soon. **[CHECK: still true when published]**

Plans are paid in one payment and do not renew by themselves, so we never charge you again unless you place an order. Cancelling means we stop the reminders about your plan and, if you ask, delete your data earlier (see below). **[CONFIRM]**

## Access after cancellation

**Yearly plans (Starter and Growth):** your access continues until the end of the paid period, including any free bonus months. **[CONFIRM]**

**Monthly plans (customers who bought one before the 2027 plans):** your access continues until the end of the current billing month. No further charges will be made after cancellation is confirmed. Monthly plans are not sold any more; when you renew, a yearly plan is the only option. **[CONFIRM]**

**After the access period ends:** **[CONFIRM: this whole paragraph replaces the current text]**

1. **Grace.** A paid plan has 3 more days after its end date with no change. A trial has no grace period.
2. **Read-only.** Then your workspace is read-only until you renew. You can still sign in, view everything and export your data, but you cannot create or change records.
3. **Renewing.** If you renew at any time, everything is back as you left it.
4. **Deletion.** If you do not renew, we delete your workspace and its data 12 months after your plan or trial ended. Before that we send you two warning emails, at about 11 months and about 11 and a half months. If you want your data deleted sooner, tell us in writing and we will do it.
5. **Records the law requires you to keep.** Laws such as the CGST Act (Section 36, GST records for 72 months from the due date of the annual return) and the Companies Act 2013 (financial records for eight years) place the duty to keep your business records on you, not on us. Export what you need from the Settings before deletion. **[CONFIRM: confirm with the CA that this allocation is correct for the customer's own books held on our system]**
6. **What we keep.** We keep our own tax and billing records for as long as the law requires: our invoices and credit notes to you and the billing details printed on them (legal name, GSTIN, state, address). **[CONFIRM]**
7. Copies of your data in our backups are removed as the backups expire. **[CONFIRM]**

## Refund eligibility

**Trial period:** no charge is made during the 15-day free trial, so no refund applies. **[CONFIRM: was 7 days]**

**Monthly plans:** we do not offer partial-month refunds. If you cancel, you retain access for the remainder of the period you have paid for.

**Yearly plans:** if you cancel within 7 days of the yearly payment and have made minimal use of the platform in that period, you may be eligible for a pro-rata refund for the unused months at our discretion. Contact us at the email above to request one. Outside this window, no refund is available but access continues for the paid year. When a refund is approved, we issue a credit note for it and your paid period ends. **[CONFIRM: the credit note and the end of the period are new; the rest is the current wording with "annual" now "yearly"]**

Free bonus months from an offer are not refunded and are not counted in a refund. **[CONFIRM]**

**Changing plan:** moving from Starter to Growth is an upgrade with credit for the unused part of your current period, not a refund. A move from Growth to Starter starts at your next renewal. Nothing is refunded for a plan change. See section 4.6 of the Terms. **[CONFIRM]**

**Technical failure:** if a payment was charged but the platform was unavailable for an extended period due solely to our error, we will consider a pro-rata credit or refund on a case-by-case basis. Contact us with details of the incident.

## How refunds are issued

Approved refunds are processed via Razorpay back to the original payment method within 5 to 7 business days. Razorpay's processing times may vary. We will email you confirmation when a refund has been initiated. We issue a credit note for the amount refunded and the GST on it, and it is sent to you and your billing contact. **[CONFIRM]**

## Disputes

If you believe a charge was made in error, contact us within 30 days of the charge date. We will investigate and respond within 5 business days. Raising a chargeback with your bank before contacting us may delay resolution.

See also: [Privacy Policy](/privacy) · [Terms of Service](/terms)
