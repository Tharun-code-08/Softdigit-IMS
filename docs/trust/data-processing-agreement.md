# Data Processing Agreement (DRAFT)

> **Draft for legal review.** Written to match the Digital Personal Data Protection Act, 2023 and the DPDP Rules,
> 2025 as notified on 13 November 2025. It is not legal advice; have an Indian lawyer review it before you sign it
> with a customer. Fill in the bracketed fields.

This Data Processing Agreement ("**DPA**") forms part of the agreement under which **Softdigit Consulting**
[legal form, registered address, CIN/Udyam number] ("**Softdigit**", the "**Processor**") provides SoftdigitIMS to
**[Customer legal name and address]** (the "**Customer**", the "**Data Fiduciary**") (the "**Agreement**").

## 1. Definitions

Terms such as *personal data*, *Data Principal*, *Data Fiduciary*, *Data Processor*, *processing*, *personal data
breach* and *Board* have the meanings given in the Digital Personal Data Protection Act, 2023 ("**DPDP Act**") and the
Digital Personal Data Protection Rules, 2025 (together, "**DPDP law**"). "**Customer Personal Data**" means personal
data that the Customer, its users or its integrations put into SoftdigitIMS.

## 2. Roles and instructions

2.1 The Customer is the Data Fiduciary for Customer Personal Data and Softdigit processes it as Data Processor on the
Customer's behalf.

2.2 Softdigit processes Customer Personal Data only to provide, secure and support SoftdigitIMS under the Agreement
and the Customer's documented instructions (the Agreement, this DPA and the Customer's use and configuration of the
service). Softdigit will tell the Customer if it believes an instruction breaks DPDP law.

2.3 The Customer is responsible for having a lawful basis (consent or a legitimate use under section 7 of the DPDP
Act) for the personal data it puts into SoftdigitIMS, and for the notices it gives its own Data Principals.

2.4 Softdigit does not sell Customer Personal Data, does not use it for its own purposes and does not use it to train
AI models.

## 3. Confidentiality

Softdigit ensures that everyone it authorises to process Customer Personal Data is bound by confidentiality, and gives
access only to people who need it for the purposes in clause 2.2.

## 4. Security

4.1 Softdigit keeps reasonable security safeguards in place, as section 8(5) of the DPDP Act and Rule 6 require,
including the measures in **Annex 2**.

4.2 Softdigit may update those measures as long as the overall level of protection does not go down.

## 5. Sub-processors

5.1 The Customer authorises the sub-processors listed in **Annex 3**.

5.2 Softdigit will give at least **30 days'** notice by email before adding or replacing a sub-processor. The Customer
may object on reasonable data-protection grounds within that period; if the parties cannot resolve the objection, the
Customer may terminate the affected service and receive a pro-rata refund of prepaid fees.

5.3 Softdigit binds each sub-processor to data-protection terms no less protective than this DPA, and remains
responsible to the Customer for its sub-processors.

## 6. Assistance with Data Principal rights

Taking into account the nature of the processing, Softdigit will help the Customer answer requests from Data
Principals to exercise their rights under sections 11 to 14 of the DPDP Act (information, correction, completion,
updating, erasure, grievance redressal and nomination), mainly through the export, edit and delete functions of
SoftdigitIMS. Softdigit forwards to the Customer any such request it receives directly, without answering it itself.

## 7. Personal data breaches

7.1 Softdigit will notify the Customer **without undue delay, and in any case within 24 hours**, after becoming aware
of a personal data breach affecting Customer Personal Data, so the Customer can meet its own obligations to inform
affected Data Principals and the Board (Rule 7, including the detailed report to the Board within 72 hours).

7.2 The notice will describe, as far as then known: the nature, extent, timing and location of the breach; the
categories and approximate number of Data Principals and records affected; the likely consequences; the measures
taken or proposed; and a contact for further information. Softdigit will provide updates as it learns more.

## 8. Retention, return and deletion

8.1 During the Agreement the Customer can export its data at any time.

8.2 On termination Softdigit will, at the Customer's choice, return Customer Personal Data in a standard export format
and then delete it from production systems within **90 days**, and from backups as they expire under the backup
schedule (currently 7 days for daily database backups).

8.3 Clause 8.2 does not apply to data that Indian law requires to be kept, such as GST records (section 36 of the CGST
Act) and books of account (Companies Act, 2013), or the minimum one-year retention of logs under Rule 8(3) of the DPDP
Rules. Softdigit keeps such data only for the required period and only for that purpose.

## 9. Audits and evidence

9.1 Once a year, and after a confirmed breach, Softdigit will provide on request its latest independent security test
summary (VAPT report or safe-to-host certificate), its OWASP ASVS self-assessment summary and its backup restore drill
report.

9.2 If those documents are not enough to show compliance with this DPA, the Customer may audit once a year, at its own
cost, with 30 days' notice, during business hours, under confidentiality, and without access to other customers' data.

## 10. Transfers outside India

Softdigit and its sub-processors may process Customer Personal Data outside India as listed in Annex 3, except in a
country or territory that the Central Government restricts under section 16 of the DPDP Act. If such a restriction
affects a sub-processor, Softdigit will stop the transfer.

## 11. Liability, term and law

11.1 Liability under this DPA is subject to the limitations in the Agreement.

11.2 This DPA lasts as long as Softdigit processes Customer Personal Data.

11.3 This DPA is governed by the laws of India. The courts at [city] have exclusive jurisdiction.

If this DPA conflicts with the Agreement on the protection of personal data, this DPA prevails.

---

Signed for **Softdigit Consulting**: ____________________ Name / title / date

Signed for **[Customer]**: ____________________ Name / title / date

---

## Annex 1: Details of processing

| | |
|---|---|
| Purpose | Providing SoftdigitIMS: inventory, purchasing, sales, invoicing, GST compliance, accounting, reporting, support |
| Data Principals | The Customer's users, employees, customers, suppliers and their contact persons |
| Personal data | Names, business and personal contact details (email, phone, address), GSTIN/PAN where they identify an individual, transaction and payment records, user activity and audit logs, files the Customer uploads |
| Special notes | SoftdigitIMS is not designed to hold children's data or health, biometric or financial-account credentials; the Customer should not put such data in it |
| Duration | The term of the Agreement plus clause 8 |

## Annex 2: Security measures

- **Tenant isolation:** each customer's records are separated in the database with PostgreSQL row-level security on every tenant table, plus checks in the application layer.
- **Access control:** role-based permissions, re-checked on every request; multi-factor authentication required for owner, administrator and accountant roles.
- **Authentication:** passwords hashed with bcrypt; rotating refresh tokens with reuse detection; rate limiting and account lockout on sign-in.
- **Encryption:** HTTPS for all traffic; secrets and integration credentials encrypted with AES-256-GCM.
- **Secure development:** code review, automated tests, static analysis (CodeQL), automated dependency updates (Dependabot), OWASP ASVS self-assessment.
- **Independent testing:** periodic VAPT by a CERT-In empanelled auditor.
- **Backups:** daily database backups, retained for 7 days, with tested restores (see the restore drill reports).
- **Logging:** audit logs of security-relevant actions, kept for at least one year.
- **Vulnerability disclosure:** a published security policy and contact (`SECURITY.md`, `/.well-known/security.txt`).

## Annex 3: Sub-processors

| Sub-processor | Purpose | Location of processing |
|---|---|---|
| [Cloud hosting provider] | Application servers and database | [country / region] |
| Cloudflare, Inc. | Content delivery, DDoS protection, bot checks | Global edge network |
| Amazon Web Services | Transactional email (Amazon SES) | India (Mumbai, ap-south-1) |
| Razorpay Software Pvt. Ltd. | Subscription payments | India |
| Google LLC | Sign in with Google; Google Analytics (with consent) | Global |
| Functional Software, Inc. (Sentry) | Error monitoring | [US / EU, per account region] |
| Anthropic, PBC | AI assistant features, only when used | United States |
