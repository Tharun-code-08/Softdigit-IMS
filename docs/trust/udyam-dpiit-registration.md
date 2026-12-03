# Udyam and DPIIT Startup India recognition

Both are free government registrations that business buyers recognise. They prove the business is real and
registered, not that the software is secure. Only the business owner can file them: both need the owner's Aadhaar,
PAN and OTPs, so nobody else (including an AI assistant) should file them for you.

Checked on 3 December 2026. Rules change: confirm on the official portals before filing.

## 1. Udyam (MSME) registration

**Where:** <https://udyamregistration.gov.in> only. It is **free**. Sites with similar names that charge a fee are
private agents, not the government portal.

**Who:** any enterprise, including a sole proprietorship.

**You need:**

- Aadhaar of the proprietor, managing partner or authorised director (OTP to the linked mobile).
- PAN of the enterprise (of the proprietor for a proprietorship). Investment and turnover are pulled from ITR and GST
  data linked to the PAN.
- GSTIN, where the business is required to have one.
- Bank account number and IFSC.
- Business address, date of starting, and the NIC activity code (software publishing/IT services, e.g. NIC 62011 /
  62013; pick the one that matches what you sell).

**Classification** (revised from 1 April 2025, S.O. 1364(E); one composite test for manufacturing and services):

| Category | Investment in plant/equipment | Turnover |
|---|---|---|
| Micro | up to ₹2.5 crore | up to ₹10 crore |
| Small | up to ₹25 crore | up to ₹100 crore |
| Medium | up to ₹125 crore | up to ₹500 crore |

**After filing:** download the Udyam certificate (PDF with a Udyam Registration Number, `UDYAM-XX-00-0000000`). Put the
number on invoices and in the DPA header, and keep the certificate in the trust folder.

**Why it helps:** MSME status on GeM and in tenders, protection against delayed payment by buyers (MSMED Act), priority
sector lending.

## 2. DPIIT Startup India recognition

**Where:** <https://www.startupindia.gov.in> (create an account), which hands the application to the National Single
Window System, <https://www.nsws.gov.in>. Free.

**Eligibility** (revised framework, February 2026):

- The entity must be a **private limited company, LLP, registered partnership firm or cooperative society**. A sole
  proprietorship does **not** qualify: register a company or LLP first if Softdigit Consulting is a proprietorship.
- Up to **10 years** since incorporation (20 years for the new Deep Tech category).
- Turnover not above **₹200 crore** in any financial year (₹300 crore for Deep Tech).
- Working on innovation or improvement of products/services, or a scalable business model with potential for jobs or
  wealth. A multi-tenant ERP with GST compliance and AI assistance can make that case; say what is new compared with
  existing ERPs.
- Not formed by splitting up or reconstructing an existing business.

**Typical documents:** certificate of incorporation/registration, entity PAN, details of directors/partners, a short
write-up of the innovation and the problem it solves, a website (`softdigitconsulting.com`) and a pitch deck or video;
any awards, patents or funding letters help. The portal shows the exact list during the application.

**Benefits:** self-certification under several labour and environmental laws, faster patent examination with fee
rebates, relaxed prior-turnover and experience conditions in government procurement (GeM), access to Startup India
schemes. The Section 80-IAC tax holiday is separate: it needs its own approval and keeps a ₹100 crore turnover limit.

## 3. Show them on the trust page

When a certificate is issued, add a line to `TRUST_EVIDENCE` in `apps/web/src/lib/trust-content.ts`, for example
"Registered MSME (Udyam UDYAM-TN-..)" and "DPIIT-recognised startup (certificate DIPP....)".

## Sources

- Udyam portal circular on the revised classification (S.O. 1364(E)): <https://udyamregistration.gov.in/docs/Circular_reverse_24102025.pdf>
- Revised MSME criteria (summary): <https://www.taxmann.com/post/blog/revised-msme-classification>
- Startup India recognition page: <https://www.startupindia.gov.in/content/sih/en/startupgov/startup_recognition_page.html>
- PIB, revised startup recognition framework (2026): <https://pib.gov.in/PressReleasePage.aspx?PRID=2224069>
- Revised framework summary (Feb 2026): <https://www.drishtiias.com/daily-updates/daily-news-analysis/revised-startup-recognition-framework/print_manually>
