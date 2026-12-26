# Data processors and personal data (outside the dashboard)

Kept in the repository on purpose, not in the Control Center: it is a governance record that changes with contracts and configuration, and it must be readable when the product is down. Update it when a provider is added, removed or reconfigured.

How it was built (2026-12-05): from the environment variables the API reads (`src/config/env.validation.ts` and `ConfigService` calls) and the client libraries it imports. **It lists what the code can send. Whether a provider is switched on in production depends on that deployment's configuration, which is not visible from the repository.**

| Processor | Used for | Personal data sent | Configured by |
|---|---|---|---|
| Anthropic | AI assistant, support bot, WhatsApp assistant | The user's messages and the business data the assistant reads for that answer. Usage records keep token counts and cost only, no prompts or replies. | `ANTHROPIC_API_KEY` |
| Amazon Web Services: SES | Sending email; bounce and complaint events | Recipient addresses, email content | `AWS_*`, `SES_EVENTS_TOPIC_ARN` |
| Amazon Web Services: SES inbound and S3 | Received mail stored as one object per message in a private bucket | Sender addresses and message content | `SES_INBOUND_TOPIC_ARN`, `AWS_*` |
| Amazon Web Services: SNS | SMS sign-in codes (India, DLT templates) | Phone numbers, one-time codes | `AWS_*` |
| Workspace SMTP servers | Mail sent through a workspace's own server | Recipient addresses, email content | per workspace; credentials encrypted with `SMTP_CREDENTIALS_KEY` |
| Razorpay | Subscription payments | Company name, payer contact details, payment references (no card data reaches SoftDigit) | `RAZORPAY_*` |
| Google | Sign in with Google; Google integrations | Email address and profile name from Google | `GOOGLE_*` / `GOOGLE_OAUTH_*` |
| Meta WhatsApp Cloud API | WhatsApp channel | Phone numbers and message content | `WHATSAPP_*` |
| Expo push service | Mobile push notifications | Device push tokens and notification text | `EXPO_ACCESS_TOKEN`, `EXPO_PUSH_URL` |
| Google Firebase Cloud Messaging | Push notifications of the HR app | Device push tokens, a fixed phrase for each kind of notice, and an id the app opens it by | `HR_PUSH_FIREBASE_KEY` |
| Sentry | Error reports | Request ID, route and user ID tags; stack traces | `SENTRY_DSN` |
| Hosting, database and Redis provider | Everything | All stored data | deployment, not in code |

## Minimal personal data: rules the code follows

- Security events (`platform_security_events`) store account IDs, addresses and routes, never email addresses, passwords or tokens.
- Sign-in failures are logged without the email address (removed from the unknown-account log line in release 8).
- The platform audit trail stores before and after values with secrets redacted. A refused or failed admin change stores the status and error code only, never the request body.
- Incident customer updates are written separately from internal notes. The tenant banner endpoint returns the published text only: no title, notes, names or diagnostic IDs.

## Open items (recommendations, not done)

- Confirm the list against production configuration and sign data processing terms where needed.
- Decide retention for `audit_logs` and `job_failures` (both kept indefinitely today; `job_failures` stores the raw job data). See `release-8.md`.
