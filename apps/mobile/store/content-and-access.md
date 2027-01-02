# Content rating, audience, ads, permissions and reviewer access

## Content rating questionnaire

Play Console, App content, Content rating. Email: enter the contact address in Play Console. Category: the one for apps that are neither games nor social apps (utility, productivity).

| Question | Answer | Note |
|---|---|---|
| Violence, blood, fear | No | |
| Sex or nudity | No | |
| Bad language | No | The app has none of its own |
| Drugs, alcohol, tobacco | No | The app promotes none; product names are what the business types |
| Gambling, real or simulated | No | |
| Can users interact or exchange content? | Yes, only inside one business | Comments on approval requests; a chat with our support team. No public posts, no strangers |
| Shares the user's location with other users | No | There is no such feature |
| Can users buy digital goods? | No | Nothing is sold in the app |
| Web browser or search engine | No | |
| AI-made content | Yes (Ask AI) | A person can report an answer, including as harmful (`apps/mobile/src/lib/assistant.ts`) |

Expected rating: everyone (3+). Play decides.

## Target audience

18 and over only. It is a business app, not made for or aimed at children. "Could it appeal to children?" No.

## Ads

**No.** There is no advertising SDK in `apps/mobile/package.json`. Advertising ID: **No** (check the built app has no `AD_ID` permission, see below).

Other declarations: financial features, none (bookkeeping only, no money is moved or lent). Government app, health, news: No.

The listing ends with a line saying this is not a government app, with the official link. Keep it while e-way bills are offered.

## Permissions

### Set in `apps/mobile/app.config.ts`

Blocked, so never in the app: `READ_SMS`, `RECEIVE_SMS`, `SEND_SMS`, `RECEIVE_MMS`, `RECEIVE_WAP_PUSH`, `READ_CONTACTS`, `WRITE_CONTACTS`, `GET_ACCOUNTS`, `READ_CALL_LOG`, `WRITE_CALL_LOG`, `RECORD_AUDIO`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `READ_MEDIA_IMAGES`.

`SYSTEM_ALERT_WINDOW` (draw over other apps) is blocked in every build except the development one.

`READ_MEDIA_IMAGES` comes with `expo-screen-capture`, for a screenshot notice the app does not ask for. With it blocked, the app does not need Play's photo and video permissions declaration. The photo picker asks for no permission on Android 13 and later.

A change to these lists needs a new build. On an Android 13 phone, pick a photo, take a photo, and check that the app lock still blocks screenshots.

Expo plugins that need something from the phone:

| Plugin | Why |
|---|---|
| `expo-camera` | Scan barcodes and take photos (sound off) |
| `expo-image-picker` | Take or pick pictures of products, goods, bills and papers (microphone off) |
| `expo-local-authentication` | App lock and "Confirm it's you" |
| `expo-notifications` | Push notifications |
| `expo-secure-store` | Keep the sign-in safe on the phone |
| `expo-sharing` | Be offered for pictures in the phone's "Share" list (asks for no permission) |

### Expected in the built app

These come from the libraries. Compare with Play Console, App bundle explorer, Permissions, after the first upload.

| Permission | Why |
|---|---|
| `CAMERA` | Barcodes and photos |
| `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE` | Talk to the server and know when the phone is offline |
| `USE_BIOMETRIC`, `USE_FINGERPRINT` | App lock and "Confirm it's you" |
| `POST_NOTIFICATIONS` | Show notifications (the app asks first) |
| `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `c2dm.permission.RECEIVE`, launcher badge permissions | Deliver push notifications |
| `VIBRATE` | Feedback on scans, taps and notifications |
| `DETECT_SCREEN_CAPTURE` | Comes with the screen capture library |
| `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` | Files on older Android |
| `com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE` | Comes with `expo-application`; the app does not read the referrer |

`AD_ID`, `READ_MEDIA_VIDEO`, `READ_MEDIA_IMAGES` and `SYSTEM_ALERT_WINDOW` are not expected. If one shows up, find out which library asks for it before you submit.

## App access (the reviewer's sign-in)

### Which account

The reviewer signs in with email and password, with the demo account made below. Its role is Inventory manager.

### Prepare the account (once)

1. The server and website of this release must be live before you submit. The store build talks to the live server.
2. Make a demo business with made-up data: products with stock, a few bills and purchases, a customer and a supplier.
3. In the Control Center, give it the Growth plan as complimentary, with an end date (up to a year ahead), and renew it before then. A free trial becomes read-only when it ends and lacks accounting, delivery notes and WhatsApp.
4. Invite a second email address you can read, as **Inventory manager**, with access to the demo shop. Accept the invite on the website and set a password.
5. Use this account in one business only.
6. Optional, to show profit and loss and balance sheet: on the website, as the demo Owner, go to Settings, "Roles & permissions", "Advanced editor", and add the accounting report permission to Inventory manager. It changes this business only.
7. Try the sign-in on a phone that never had the app.

Even with step 6, this role cannot approve purchase orders or journal and payment entries, or manage users. To keep the business details as they are during the review, take the right to change them away from Inventory manager in the same "Advanced editor", or check them afterwards.

### What to type in Play Console

App content, App access: "All or some functionality is restricted", add instructions.

- Instruction name: Demo business
- Username and password: the demo account's. Enter them in Play Console only, never in this file or anywhere else in the repository.
- Other instructions:

```text
First set a screen lock on the phone: a few actions ask you to confirm with it. Then use the Email and Password boxes (below "or use your email", if that line is shown) and tap Sign in. If a lock screen appears, use the phone's own PIN or fingerprint. If asked "Add your mobile number?", tap Not now. Tabs: Home, Products, Create (the plus, which opens a window), Documents, More. Settings, including Delete my account, is reached from More. Please keep the account's settings as they are during the review.
```

### During and after the review

- Keep the screen lock step in the instructions: actions such as damaged stock or credit notes use it to confirm the person.
- The reviewer may try "Delete my account". Afterwards, cancel any open request on the demo account (you have 30 days).
- Do not change the password during the review.
