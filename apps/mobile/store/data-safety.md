# Play "Data safety" form

Answers from the code and from what the library makers publish, 1 January 2027. Check them against the store build, and again before a later release. Paths that start with `app/` or `src/` are inside `apps/mobile`; other paths are from the repository root.

Play's words:

- **Collected**: sent off the phone, by the app or by a library inside it. Data used only in memory counts too.
- **Shared**: given to another company. Not counted: a company that only processes it for us (Amazon Web Services, Meta, Google, Expo, Sentry, and an AI provider under processing terms), and a transfer the person starts and expects (share a PDF, send on WhatsApp or email, send an e-way bill to the GST portal, sign in with Google).

## Data collection and security

| Question | Answer | Where to see it |
|---|---|---|
| Does the app collect or share user data? | Yes | The tables below |
| Is all user data encrypted in transit? | Yes. Store builds take `https://` only, plain traffic is off, and the libraries below use HTTPS | `app.config.ts`, `apps/mobile/plugins/with-cleartext-traffic.js` |
| Account creation methods | "Username and password" (invited people set one), "Username and other authentication" (email and mobile codes), "OAuth" (Google) | `app/invite.tsx`, `app/(auth)/create-account.tsx`, `src/lib/auth/google-sign-in.ts` |
| Delete account URL | https://softdigitconsulting.com/delete-account/ (must be live before you submit) | `apps/web/src/pages/DeleteAccountPage.tsx` |
| Can people ask for some data to be deleted and keep the account? | Yes: delete Ask AI chats in the app; anything else through support | `app/(app)/assistant-chats.tsx`, `apps/web/src/pages/PrivacyPolicyPage.tsx` section 11 |
| Independent security review | No | |

## Data types

For every type below: **Shared: No** (see the AI note and "What libraries send"), **Processed ephemerally: No**.

Purposes: App = App functionality, Account = Account management, Comms = Developer communications, Marketing = Advertising or marketing, Security = Fraud prevention, security and compliance, Analytics = Analytics.

| Play data type | Collected | Required or optional | Purposes | What it is, and where |
|---|---|---|---|---|
| Location: Precise location | **Yes** | Optional | App | GPS coordinates that a camera can write into a photo. The app takes them out before upload (`src/lib/photo-tags.ts`). Change to **No** only after the bytes a real phone sends have been checked |
| Personal info: Name | Yes | Required | App, Account, Comms | The person's name; customers' and suppliers' names. `app/(auth)/create-account.tsx`, `app/(app)/customers/edit.tsx` |
| Personal info: Email address | Yes | Required | App, Account, Comms, Marketing, Security | Sign-in and emails; customers' and suppliers' emails. `src/lib/session.ts`, privacy page section 4 (marketing opt-out) |
| Personal info: User IDs | Yes | Required | App, Account, Security | Account ID, also put on server error reports. `apps/api/src/common/observability/sentry.ts` |
| Personal info: Address | Yes | Optional | App | Business, customer and supplier addresses. `app/(app)/settings/business.tsx`, `customers/edit.tsx`, `suppliers/edit.tsx` |
| Personal info: Phone number | Yes | Required (sign-up asks for it) | App, Account, Security | Own mobile number; customers' and suppliers' numbers. `app/(auth)/create-account.tsx`, `app/(auth)/code.tsx`, `app/(app)/pos/index.tsx` |
| Personal info: Other info | Yes | Optional | App, Analytics | Job role and business size (`app/welcome/about.tsx`); GSTIN, PAN, contact person (`customers/edit.tsx`, `suppliers/edit.tsx`); vehicle number and transporter on e-way bills (`app/(app)/eway-bills/new.tsx`); Google profile picture |
| Financial info: Purchase history | Yes | Required | App | The business's purchase orders, bills and payments. Declared to be safe. `app/(app)/invoices/new.tsx`, `app/(app)/record-payment.tsx` |
| Financial info: Other financial info | Yes | Required | App | Payment references, prices, balances and accounts. `app/(app)/record-payment.tsx`, `app/(app)/statement.tsx` |
| Messages: Other in-app messages | Yes | Optional | App | Ask AI chats, support chat, comments on approvals. `src/hooks/use-assistant.ts`, `app/(app)/support.tsx`, `app/(app)/approvals/[id].tsx` |
| Photos and videos: Photos | Yes | Optional | App | Papers for Ask AI, photographed or shared from another app (files kept 30 days), and pictures of products, damaged and returned goods, and on comments. `src/components/assistant/PhotoSheet.tsx`, `app/(app)/share-in.tsx`, `src/hooks/use-record-comments.ts`, `src/hooks/use-supplier-returns.ts`, `apps/api/src/modules/agent-platform/reading/reading-store.service.ts` |
| Files and docs: Files and docs | Yes | Optional | App | PDFs that a person adds to a comment or to a supplier's bill, and in HR. `src/lib/files/pick-file.ts`, `src/hooks/use-record-comments.ts` |
| App activity: App interactions | Yes | Required | App, Security, Analytics | The server logs each request with the account ID, and keeps an activity log. `apps/api/src/main.ts` |
| App activity: In-app search history | Yes | Optional | App | Search words are part of the address the server logs. `apps/api/src/main.ts`, `apps/api/src/common/utils/redact-url.ts` |
| App activity: Other user-generated content | Yes | Required | App | Products, notes, payment request messages and other records people type |
| App info and performance: Crash logs | Yes | Required (no switch in the app) | App, Analytics | Expo Update sends the IDs of updates that failed and the last start-up error (every store build). Sentry gets crash reports if the build has `EXPO_PUBLIC_SENTRY_DSN`. `app.config.ts` (`updates`), `src/lib/crash-reporting.ts` |
| App info and performance: Diagnostics | Yes | Required | App, Analytics | Phone name, Android version, app version (our server, `src/lib/device-info.ts`, `src/lib/auth/client-headers.ts`). Phone maker and model, speed and error measures (Google ML Kit) |
| Device or other IDs | Yes | Required | App, Account, Security, Analytics | Our own random ID and the push token (`src/lib/device-id.ts`, `src/lib/device-registration.ts`); per-install IDs of Expo Update, Google Firebase, Google ML Kit, and Sentry if on. Not the advertising ID |

**Answer No** for: approximate location; race, politics or sexual orientation; user payment info (the app takes no card or bank details of the person and sends nothing to a payment provider); credit score; health; fitness; emails; SMS or MMS; videos; voice, music and other audio; calendar; contacts; installed apps; other actions; web browsing history; other app performance data.

Why:

- Location, contacts, sound and text message permissions are blocked in `app.config.ts`. The server keeps the IP address for security; the code does not turn it into a location.
- The app sells nothing. Plans are not bought in the app (`src/lib/plan-wording.ts`).
- Fingerprint and face stay on the phone.
- There is no advertising SDK, and the app adds no analytics SDK of its own. Some libraries still send usage and diagnostic data (below).
- The app sees only the files that a person picks, and the pictures that they share with it from another app. What is shared before a sign-in is not copied, and nothing is sent before a tap.

### What libraries send

| Library | Comes with | Goes to | What |
|---|---|---|---|
| ML Kit barcode scanning | `expo-camera` | Google | Phone maker, model and Android version; app package and version; a per-install ID; speed measures, event types, error codes. [Google's statement](https://developers.google.com/ml-kit/android-data-disclosure): used for diagnostics and usage analytics, not passed to third parties |
| Firebase Cloud Messaging and Installations | `expo-notifications` | Google | A per-install ID, app version. [Google's statement](https://firebase.google.com/docs/android/play-data-disclosure) |
| Expo Update | `expo-updates` | Expo | A per-install ID on each update check, update IDs, the last start-up error; Expo also keeps the IP address. [Expo's statement](https://docs.expo.dev/eas-update/store-privacy-declarations/) |
| Sentry (only with a DSN) | `@sentry/react-native` | Sentry | Crash reports, phone and app details, an install ID. The app removes typed text, the account and the device name from the reports its own code sends |
| Android Credential Manager, from the first version that keeps people signed in on a new phone | Google Play services | Google | A key with the account ID, never the name or the email. Carried to the person's new phone, and encrypted in their Google backup if they use one. Our server keeps only the public half |

"Shared: No" treats these as processing for us, under the makers' terms.

### What goes to WhatsApp, email, text, push and payment providers

| To | What | When |
|---|---|---|
| Meta (WhatsApp) | The recipient's mobile number and the document; a sign-in or sign-up code | The person taps send, or asks for a code by WhatsApp. The business's settings may also send messages |
| Email (Amazon Web Services, or the business's own mail server) | Recipient address, the document PDF, the payment request message, returned-goods photos | The person taps to send ("Email invoice", "Ask for payment", "Send to supplier"). The server also sends some documents by itself, as the business's settings say |
| Text messages (Amazon Web Services) | Mobile number and code | Sign-up and sign-in |
| Expo, then Google push | Push token and the notification's text | Notifications are allowed |
| GST portal, through a licensed provider | E-way bill details, including vehicle number and transporter | The person generates or cancels an e-way bill there |
| Payment provider | Nothing | The app takes no payment |

These go to the business's own customers and suppliers, to the government portal the person chose, or to companies that only deliver the message, so "Shared" stays No.

### AI note

Photos are read by models inside Amazon Web Services. The text read from a photo, the caption, what a person types to Ask AI or support chat, and the records the assistant looks up (which can include customers' and suppliers' names and amounts) go to the chat provider, which is set on the server.

"Shared: No" holds for a provider whose terms make it process the data for us only. If its terms let it use the data for its own purposes (such as training), answer **Shared: Yes** (purpose: App functionality) for messages, personal info, financial info and user content.

## How a person asks for deletion

- **In the app**: Settings, "Delete my account" (`app/(app)/settings/delete-account.tsx`; during sign-up `app/welcome/delete-account.tsx`).
- **On the web**: https://softdigitconsulting.com/delete-account/. Enter the email, open the emailed link and confirm. An account without a real email has to write to support.
- **Completing a request**: the platform team completes it in the Control Center ("Account deletions") within 30 days (`apps/api/src/modules/auth/account-deletion.service.ts`).
- **What is erased**: sign-in, name, email and mobile number, sessions, devices, push registrations, the Google link, Ask AI chat messages. The person can cancel while the request is open.
- **Only owner of a business**: asking in the app closes the business at once, only support can open it again, and the logins of people who work nowhere else are erased too.
- **What stays**: business records (shown as "Deleted user") with their pictures; the activity log (can hold name and email, and has IP address and browser text); the record of terms accepted (IP address, browser text); records the law requires; the free trial record; support chats until their retention time ends (365 days unless set otherwise); photos given to Ask AI until their 30-day limit, and the text read from them (deleting the chats first removes both).
