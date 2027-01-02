import { mailFromProblem, mailTransportProblem } from '../common/mail/platform-sender';
import { webLinkProblem } from '../common/mail/web-link-config';
import { readAwsSmsConfig } from '../common/otp/aws-sms-config';
import * as Joi from 'joi';
import { APP_CERTIFICATES } from '../common/auth/app-certificates';
import { isGstStateCode } from '../common/utils/gst-states';
import { isValidGstin } from '../common/utils/gstin';
import { parseModelPrices } from '../modules/agent-platform/ai/usage/model-cost';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'staging', 'test').default('development'),
  API_PORT: Joi.number().default(3000),
  DATABASE_URL: Joi.string().required(),
  /** Most database connections per API process (src/prisma/pg-adapter.ts). Keep processes × this under Postgres's max_connections. */
  DATABASE_POOL_MAX: Joi.number().integer().min(1).max(200).empty('').default(10),

  JWT_SECRET: Joi.string().trim().min(32).required(),
  REFRESH_SECRET: Joi.string().trim().min(32).required(),
  COOKIE_SECRET: Joi.string().trim().min(32).optional(),

  JWT_ACCESS_EXPIRES: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRES: Joi.string().pattern(/^\d+[mhd]$/).default('400d'),
  // Phone-app sessions (common/auth/app-session.ts): sliding lifetime and its hard cap.
  MOBILE_REFRESH_EXPIRES: Joi.string().pattern(/^\d+[mhd]$/).default('60d'),
  MOBILE_SESSION_MAX_AGE: Joi.string().pattern(/^\d+[mhd]$/).default('180d'),
  // The certificates the phone app is signed with, as Play Console shows them (SHA-256), for the sign-in that comes back on a new phone
  // (common/auth/app-certificates.ts). Empty: that is off.
  MOBILE_APP_CERTS: Joi.string().trim().pattern(APP_CERTIFICATES, 'SHA-256 fingerprints').empty('').optional(),
  // The oldest HR app that is still served (common/guards/app-version.guard.ts). Empty: every version is.
  HR_APP_MIN_VERSION: Joi.string().trim().pattern(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/).empty('').optional(),
  // Until the day before this one a bank account of staff is saved only after their yes (modules/hr-notice/bank-yes.service.ts).
  HR_BANK_YES_UNTIL: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).empty('').default('2027-05-13'),
  // From this day on the file of a deleted document of staff goes only one year after it was added (modules/hr-documents/hr-documents.service.ts).
  HR_KEEP_ONE_YEAR_FROM: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).empty('').default('2027-05-13'),
  REFRESH_COOKIE_NAME: Joi.string().default('session_id'),
  AUTH_COOKIE_SAME_SITE: Joi.string().valid('lax', 'strict', 'none').optional(),

  BCRYPT_ROUNDS: Joi.number().integer().min(10).max(14).default(12),
  INVITE_TTL_HOURS: Joi.number().integer().min(1).max(168).default(72),

  WEB_ORIGIN: Joi.string().optional(),
  /**
   * The address of the web app, which every link in an email starts with (invitations, password
   * resets, quote portals, plan mails, unsubscribe). Defaults to the first WEB_ORIGIN entry.
   * Production refuses to start unless it is an https address (webLinkProblem).
   */
  PUBLIC_WEB_URL: Joi.string().uri().optional(),
  /** Where this server is reached from outside, for the links of lead forms. Unset: the web app's own API address. */
  PUBLIC_API_URL: Joi.string().uri().optional(),
  ALLOW_TUNNEL_ORIGINS: Joi.boolean().truthy('true', '1').falsy('false', '0').default(false),
  /** Serve Swagger UI at /api/docs in production (always on in other environments). */
  ENABLE_SWAGGER: Joi.boolean().truthy('true', '1').falsy('false', '0').default(false),
  // The mock GST portal provider issues test IRNs: offered outside production, and in production only when set.
  GSP_ALLOW_MOCK: Joi.boolean().truthy('true', '1', 'yes').falsy('false', '0', 'no').default(false),
  /** Which Masters India environment the GSP adapter calls: its sandbox (default) or production. */
  MASTERSINDIA_ENV: Joi.string().valid('sandbox', 'production').default('sandbox'),
  /** SoftDigit's Adaequare GSP app ID and secret; Adaequare is offered as a provider only when both are set. */
  ADAEQUARE_APP_ID: Joi.string().allow('').optional(),
  ADAEQUARE_APP_SECRET: Joi.string().allow('').optional(),
  /** Which Adaequare environment the GSP adapter calls: its sandbox (default) or production. */
  ADAEQUARE_ENV: Joi.string().valid('sandbox', 'production').default('sandbox'),

  // SMTP for the product's own mail (password reset, welcome, billing, alerts, invitations
  // from workspaces without a sender). Amazon SES, Zoho or any SMTP provider.
  SMTP_HOST: Joi.string().optional(),
  SMTP_PORT: Joi.number().integer().min(1).max(65535).default(587),
  SMTP_SECURE: Joi.boolean().truthy('true', '1').falsy('false', '0').default(false),
  SMTP_USER: Joi.string().optional(),
  SMTP_PASS: Joi.string().optional(),
  /**
   * `json` captures mail instead of sending it (tests and CI); unset or `smtp` sends over SMTP;
   * `ses` sends through the Amazon SES API with the server's AWS role (no SMTP password).
   */
  MAIL_TRANSPORT: Joi.string().trim().lowercase().valid('smtp', 'json', 'ses').empty('').optional(),
  /** Region of the SES account for MAIL_TRANSPORT=ses; AWS_REGION when unset. */
  SES_REGION: Joi.string().trim().optional(),
  /** Signs the unsubscribe links in product tips; JWT_SECRET when unset. */
  EMAIL_PREFERENCES_SECRET: Joi.string().min(32).optional(),
  /**
   * The address mail is sent from. Unset: SMTP_USER when that is a mailbox (Zoho needs the
   * two to match). Required in production when SMTP_USER is not an address (Amazon SES);
   * see mailFromProblem.
   */
  MAIL_FROM: Joi.string().email().optional(),
  MAIL_REPLY_TO: Joi.string().email().optional(),
  /**
   * The mail domain workspace addresses live on (name@this-domain), sent through the SMTP
   * settings above. Unset turns workspace addresses off. Set it only when that provider may
   * send from any address on the domain (Amazon SES with the domain verified; not a mailbox).
   */
  WORKSPACE_MAIL_DOMAIN: Joi.string().trim().lowercase().hostname().empty('').optional(),
  /**
   * Delivery tracking with Amazon SES. SES_CONFIGURATION_SET: the configuration set whose
   * events (delivered, bounced, marked as spam) are published to an SNS topic; outgoing
   * platform mail names it. SES_EVENTS_TOPIC_ARN: that topic; the webhook
   * (/webhooks/ses/events) accepts messages from it alone. Unset: tracking is off.
   */
  SES_CONFIGURATION_SET: Joi.string().trim().pattern(/^[A-Za-z0-9_-]{1,64}$/).empty('').optional(),
  /**
   * The configuration set for a workspace's own mail (documents, its Softdigit address, its own
   * domain). It publishes to the same topic, and its suppression options override the account
   * list, so one workspace's bounced customer does not block that address for everyone.
   * SES_CONFIGURATION_SET keeps serving platform mail, and workspace mail too while this is unset.
   */
  SES_BUSINESS_CONFIGURATION_SET: Joi.string().trim().pattern(/^[A-Za-z0-9_-]{1,64}$/).empty('').optional(),
  /**
   * Campaign email from the Control Center (mail plan 3.1). It goes out on its own subdomain, from MARKETING_FROM,
   * through its own configuration set (open and click tracking, suppression for bounces only). Campaigns are refused
   * unless both are set, and sent only while MARKETING_SEND_ENABLED is "true" (off until the AWS setup is done).
   * Commercial email must show a postal address: MARKETING_POSTAL_ADDRESS.
   */
  MARKETING_FROM: Joi.string().trim().email().empty('').optional(),
  MARKETING_SES_CONFIGURATION_SET: Joi.string().trim().pattern(/^[A-Za-z0-9_-]{1,64}$/).empty('').optional(),
  MARKETING_SEND_ENABLED: Joi.string().trim().valid('true', 'false').empty('').optional(),
  MARKETING_POSTAL_ADDRESS: Joi.string().trim().max(300).empty('').optional(),
  /**
   * Sending from a workspace's own domain through the platform's mail provider (mail plan 3.2). Off unless "true":
   * the connect and check routes refuse and mail never goes out as a workspace's own domain. Turn on only once the
   * server's role may create and read email identities (see predeploy-env-check).
   */
  OWN_DOMAIN_SENDING_ENABLED: Joi.string().trim().valid('true', 'false').empty('').optional(),
  /** Recipients a day the platform relays for all workspaces together ("<Shop> via SoftdigitIMS"); 20000 when unset. */
  BUSINESS_RELAY_GLOBAL_DAILY_CAP: Joi.number().integer().min(1).optional(),
  SES_EVENTS_TOPIC_ARN: Joi.string().trim().pattern(/^arn:aws[a-z-]*:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]{1,256}$/).empty('').optional(),
  /**
   * Receiving mail at workspace addresses. Amazon SES saves each message to MAIL_INBOUND_BUCKET
   * and announces it on SES_INBOUND_TOPIC_ARN; the webhook (/webhooks/ses/inbound) accepts
   * messages from that topic alone. The key pair may only read that bucket. Unset: nothing is
   * received and replies keep going to the owner's own inbox.
   */
  SES_INBOUND_TOPIC_ARN: Joi.string().trim().pattern(/^arn:aws[a-z-]*:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]{1,256}$/).empty('').optional(),
  MAIL_INBOUND_BUCKET: Joi.string().trim().pattern(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).empty('').optional(),
  MAIL_INBOUND_REGION: Joi.string().trim().pattern(/^[a-z]{2}-[a-z]+-\d$/).empty('').optional(),
  MAIL_INBOUND_ACCESS_KEY_ID: Joi.string().trim().empty('').optional(),
  MAIL_INBOUND_SECRET_ACCESS_KEY: Joi.string().trim().empty('').optional(),
  /** Optional BCC copy (e.g. office@…) for outbound quotation emails. */
  MAIL_BCC: Joi.string().email().optional(),
  ADMIN_NOTIFICATION_EMAIL: Joi.string().email().optional(),
  /** Comma-separated emails allowed to access /platform/* APIs and UI. */
  PLATFORM_ADMIN_EMAILS: Joi.string().trim().empty('').optional(),
  PLATFORM_ADMIN_MFA_REQUIRED: Joi.string().trim().lowercase().valid('true', 'false').optional(),

  /** Support Center (release 2). Each has a safe default in support-config.ts; out-of-range values fail start-up. */
  SUPPORT_AI_MONTHLY_CAP_CENTS: Joi.number().integer().min(0).max(10_000_000).optional(),
  SUPPORT_RETENTION_DAYS: Joi.number().integer().min(30).max(3_650).optional(),
  JOB_FAILURE_RETENTION_DAYS: Joi.number().integer().min(7).max(3_650).optional(),
  AUDIT_LOG_RETENTION_DAYS: Joi.number().integer().min(365).max(3_650).optional(),
  SUPPORT_FIRST_RESPONSE_MINUTES: Joi.number().integer().min(5).max(10_080).optional(),
  SUPPORT_REOPEN_DAYS: Joi.number().integer().min(1).max(90).optional(),
  SUPPORT_BOT_TIMEOUT_SECONDS: Joi.number().integer().min(5).max(300).optional(),
  SUPPORT_STUCK_SECONDS: Joi.number().integer().min(30).max(3_600).optional(),
  SUPPORT_SWEEP_ENABLED: Joi.string().trim().lowercase().valid('true', 'false').optional(),
  /**
   * The daily alert checks at 07:30 in India: low stock, quote deadlines, contracts and late orders, with at most one email
   * a day to staff for each kind and shop. Off unless "true". The button on the page of alerts works either way.
   */
  ALERT_CHECKS_ENABLED: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),
  ADMIN_PUBLIC_URL: Joi.string().trim().uri({ scheme: ['http', 'https'] }).allow('').optional(),

  RATE_LIMIT_AUTH_TTL: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_AUTH_LIMIT: Joi.number().integer().min(1).default(10),
  RATE_LIMIT_GLOBAL_TTL: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_GLOBAL_LIMIT: Joi.number().integer().min(1).default(120),

  REDIS_HOST: Joi.string().default('127.0.0.1'),
  REDIS_PORT: Joi.number().default(6379),
  /** The Redis database for the cache, throttler and every queue (two apps on one Redis need different ones). */
  REDIS_DB: Joi.number().integer().min(0).default(0),
  REDIS_USERNAME: Joi.string().trim().empty('').optional(),
  REDIS_PASSWORD: Joi.string().empty('').optional(),
  EXPORT_STORAGE_DIR: Joi.string().default('./storage/exports'),
  UPLOAD_STORAGE_DIR: Joi.string().default('./storage/uploads'),
  // Files attached to comments. Unset in production: they cannot be uploaded (text comments still work).
  ATTACHMENTS_STORAGE: Joi.string().valid('local', 's3').empty('').optional(),
  ATTACHMENTS_DIR: Joi.string().default('./storage/attachments'),
  ATTACHMENTS_S3_BUCKET: Joi.string().trim().empty('').when('ATTACHMENTS_STORAGE', { is: 's3', then: Joi.required() }),
  ATTACHMENTS_S3_REGION: Joi.string().trim().empty('').optional(),

  // Optional: webhook URL for outbound alert deliveries; when unset the
  // notifications worker still drains queue jobs but does not POST anywhere.
  NOTIFICATIONS_WEBHOOK_URL: Joi.string().uri().optional(),
  NOTIFICATIONS_TIMEOUT_MS: Joi.number().integer().min(1_000).max(60_000).default(5_000),

  // Phase 3 lockout knobs (used by AuthService).
  LOCKOUT_THRESHOLD: Joi.number().integer().min(3).max(20).default(5),
  LOCKOUT_DURATION_MIN: Joi.number().integer().min(1).max(720).default(15),

  SIGNUP_ENABLED: Joi.boolean().truthy('true', '1').falsy('false', '0').default(true),
  MFA_CHALLENGE_TTL_MIN: Joi.number().integer().min(5).max(60).default(15),
  MFA_LOGIN_MAX_ATTEMPTS: Joi.number().integer().min(3).max(10).default(5),
  MFA_BACKUP_CODE_COUNT: Joi.number().integer().min(4).max(20).default(8),
  MFA_TRUSTED_DEVICE_DAYS: Joi.number().integer().min(1).max(30).default(7),
  MFA_SECRET_ENCRYPTION_KEY: Joi.string().trim().empty('').optional(),
  /** Encrypts sender SMTP passwords; falls back to APP_SECRET / JWT_SECRET when unset. */
  SMTP_CREDENTIALS_KEY: Joi.string().trim().empty('').optional(),
  /** Old SMTP_CREDENTIALS_KEY during a rotation; passwords are re-encrypted on boot. */
  SMTP_CREDENTIALS_KEY_PREVIOUS: Joi.string().trim().empty('').optional(),
  /** Signs supplier portal (RFQ) links. Required: RFQ links cannot be signed or checked without it. */
  SUPPLIER_PORTAL_SECRET: Joi.string().trim().empty('').optional(),
  /** Optional Cloudflare Turnstile; empty string in .env is treated as unset. */
  TURNSTILE_SITE_KEY: Joi.string().trim().empty('').optional(),
  TURNSTILE_SECRET_KEY: Joi.string().trim().empty('').optional(),
  // Phone codes (trial verification). Only the local test provider exists today; with
  // no provider the trial is unavailable. The dummy provider is refused in production.
  OTP_PROVIDER: Joi.string().trim().lowercase().valid('dummy', 'aws-sms').empty('').optional(),
  // Mobile A12: pushes to the phone app through Expo's push service. Unset = off.
  PUSH_PROVIDER: Joi.string().trim().lowercase().valid('expo').empty('').optional(),
  // Pushes to the HR app through Firebase. Unset = off. One that cannot be read is said in the log and does not stop the server.
  HR_PUSH_FIREBASE_KEY: Joi.string().trim().empty('').optional(),
  EXPO_ACCESS_TOKEN: Joi.string().trim().empty('').optional(),
  EXPO_PUSH_URL: Joi.string().trim().uri({ scheme: ['http', 'https'] }).empty('').optional(),
  // AWS End User Messaging SMS (OTP_PROVIDER=aws-sms); checked together by otpProviderProblem.
  /** dlt (default: local India routes, DLT registered) or ildo (international routes, no DLT). */
  OTP_SMS_ROUTE: Joi.string().trim().lowercase().valid('dlt', 'ildo').empty('').optional(),
  OTP_AWS_REGION: Joi.string().trim().empty('').optional(),
  OTP_AWS_ACCESS_KEY_ID: Joi.string().trim().empty('').optional(),
  OTP_AWS_SECRET_ACCESS_KEY: Joi.string().trim().empty('').optional(),
  OTP_SMS_SENDER_ID: Joi.string().trim().empty('').optional(),
  OTP_DLT_ENTITY_ID: Joi.string().trim().empty('').optional(),
  OTP_SMS_CONFIGURATION_SET: Joi.string().trim().empty('').optional(),
  OTP_DLT_TEMPLATE_ID_SIGN_IN: Joi.string().trim().empty('').optional(),
  OTP_DLT_TEMPLATE_ID_LINK: Joi.string().trim().empty('').optional(),
  OTP_DLT_TEMPLATE_ID_SIGN_UP: Joi.string().trim().empty('').optional(),
  OTP_DLT_TEMPLATE_ID_TRIAL: Joi.string().trim().empty('').optional(),
  OTP_SMS_TEXT_SIGN_IN: Joi.string().empty('').optional(),
  OTP_SMS_TEXT_LINK: Joi.string().empty('').optional(),
  OTP_SMS_TEXT_SIGN_UP: Joi.string().empty('').optional(),
  OTP_SMS_TEXT_TRIAL: Joi.string().empty('').optional(),
  OTP_DUMMY_CODE: Joi.string().pattern(/^\d{6}$/).empty('').optional(),
  // Most text-message codes sent in any 24 hours (all purposes); 0 pauses them.
  OTP_DAILY_SMS_CAP: Joi.number().integer().min(0).empty('').optional(),
  // Kill switch: true turns every text-message code off (sign-in, adding a number, the trial).
  OTP_SMS_DISABLED: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),

  // Phase 2 observability knobs.
  SLOW_QUERY_MS: Joi.number().integer().min(50).default(200),
  SENTRY_DSN: Joi.string().uri().optional(),
  SENTRY_ENVIRONMENT: Joi.string().optional(),
  SENTRY_RELEASE: Joi.string().optional(),

  APP_DEBUG: Joi.boolean().truthy('true', '1').falsy('false', '0').default(false),

  // Agent Platform — WhatsApp (Meta Cloud API). All optional: without creds the
  // webhook rejects unsigned posts and the send adapter reports "not configured".
  WHATSAPP_API_URL: Joi.string().uri().optional(),
  // How long to wait for more photos of the same note before reading them together (milliseconds; default 4000).
  WHATSAPP_ALBUM_WINDOW_MS: Joi.number().integer().min(0).max(30_000).optional(),
  // The assistant's number as people dial it, for wa.me links and QRs; read from Meta when unset.
  WHATSAPP_DISPLAY_NUMBER: Joi.string().trim().empty('').optional(),
  // Hours a list draft made from a photo waits for approval before it is cancelled (default 48).
  AI_LIST_DRAFT_TTL_HOURS: Joi.number().min(1).max(720).optional(),
  WHATSAPP_PHONE_NUMBER_ID: Joi.string().trim().empty('').optional(),
  WHATSAPP_ACCESS_TOKEN: Joi.string().trim().empty('').optional(),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: Joi.string().trim().empty('').optional(),
  WHATSAPP_APP_SECRET: Joi.string().trim().empty('').optional(),
  // Workspaces connecting their own WhatsApp Business number (Meta Embedded Signup): the Meta
  // app id (same app as WHATSAPP_APP_SECRET) and the Embedded Signup configuration id.
  META_APP_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_BUSINESS_GRAPH_URL: Joi.string().uri().optional(),
  // Leads of Facebook and Instagram forms (CRM): the Facebook Login for Business configuration of the same Meta app, and
  // the word typed into the app's webhook settings for Pages. Without both, no Page can be connected.
  META_LEADS_CONFIG_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  META_LEADS_VERIFY_TOKEN: Joi.string().trim().empty('').optional(),
  // Workspaces with no number of their own send documents from Softdigit's number (WHATSAPP_PHONE_NUMBER_ID), once
  // WHATSAPP_PLATFORM_WABA_ID names its business account. Set this to a connected number's id to use that one instead.
  WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_PLATFORM_WABA_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  // Comma-separated phone number ids of connected numbers an administrator may give to other workspaces.
  WHATSAPP_SHARED_SENDER_PHONE_NUMBER_IDS: Joi.string().trim().empty('').pattern(/^\d+(\s*,\s*\d+)*$/).optional(),
  // WhatsApp forms (Flows) the assistant sends: the id Meta gives a Flow once `npm run whatsapp:flows` has created it. Without
  // it the form is not offered and the assistant asks in chat as before. WHATSAPP_FLOWS_MODE=draft opens the unpublished
  // version, for trying a form on a phone before it is published. WHATSAPP_PLATFORM_WABA_ID (already used for the sign-in
  // code template) is also what the script needs to create the Flow.
  WHATSAPP_FLOW_ADD_PRODUCT_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_EDIT_PRODUCT_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_PURCHASE_ORDER_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_SALES_ORDER_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_INVOICE_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_STOCK_TRANSFER_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_WRITE_OFF_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_STOCK_COUNT_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_CUSTOMER_RETURN_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_SUPPLIER_RETURN_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_FILL_DRAFT_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOW_RECEIVE_GOODS_ID: Joi.string().trim().empty('').pattern(/^\d+$/).optional(),
  WHATSAPP_FLOWS_MODE: Joi.string().trim().lowercase().valid('draft', 'published').optional(),
  // Comma-separated company ids: only these workspaces are offered the forms (for trying them on a server others use).
  // Unset or empty: every workspace. A value with no id in it is refused, so a slip cannot open the forms to all.
  WHATSAPP_FLOWS_COMPANY_IDS: Joi.string().trim().empty('').pattern(/^[\w-]+(\s*,\s*[\w-]+)*(\s*,)?$/).optional(),
  // The document engine's replies outside Meta's 24-hour window: an approved template with the message
  // as its one body parameter (WHATSAPP_INTAKE_TEMPLATE_LANG its language, default en). Without the
  // template nothing is sent outside the window.
  WHATSAPP_INTAKE_TEMPLATE: Joi.string().trim().empty('').pattern(/^[a-z0-9_]{1,512}$/).optional(),
  WHATSAPP_INTAKE_TEMPLATE_LANG: Joi.string().trim().empty('').pattern(/^[a-z-]{1,16}$/).optional(),
  // Approved wordings for the daily summary, comma-separated, each taking the same five values
  // (header name; date, orders, revenue, lowStock, overdue). Default: daily_business_summary.
  WHATSAPP_SUMMARY_TEMPLATES: Joi.string().trim().empty('').pattern(/^[\w-]+(\s*,\s*[\w-]+)*(\s*,)?$/).optional(),
  // Virus scanning of uploads (Ask AI files and photos) with a ClamAV daemon: unset = no scanning.
  // CLAMAV_PORT defaults to 3310. A daemon that is down is fail-open, with a logged warning.
  CLAMAV_HOST: Joi.string().trim().empty('').hostname().optional(),
  CLAMAV_PORT: Joi.number().integer().min(1).max(65_535).optional(),

  // Agent Platform — AI layer. Provider-neutral config: switching providers is
  // env-only (AI_PROVIDER selects the implementation behind the DI token).
  // Key optional (assistant degrades gracefully); the model id is config, never
  // hardcoded — override per tenant in ai_settings, or globally here.
  AI_PROVIDER: Joi.string().valid('deepseek', 'fireworks', 'openai', 'anthropic').default('deepseek'),
  AI_API_KEY: Joi.string().trim().empty('').optional(),
  /** Claude key for AI_PROVIDER=anthropic (AI_API_KEY is used when this is unset). */
  ANTHROPIC_API_KEY: Joi.string().trim().empty('').optional(),
  /** Claude effort level (low | medium | high | xhigh | max); unset = the model's default. */
  AI_EFFORT: Joi.string().trim().lowercase().valid('low', 'medium', 'high', 'xhigh', 'max').empty('').optional(),
  /** How random the model may be, 0 to 2 (default 0.2: the same question, the same answer); "off" leaves it to the model. */
  AI_TEMPERATURE: Joi.alternatives(Joi.number().min(0).max(2), Joi.string().trim().lowercase().valid('off')).empty('').optional(),
  AI_BASE_URL: Joi.string().uri().optional(),
  /**
   * Voice notes on WhatsApp. `transcribe` hears them with Amazon Transcribe (the instance role needs
   * transcribe:StartStreamTranscription); otherwise any OpenAI-compatible /audio/transcriptions service with a key.
   * Off while neither is set (a voice note then gets "please type it"). Base URL defaults to OpenAI; model to whisper-1.
   */
  SPEECH_TO_TEXT_PROVIDER: Joi.string().trim().lowercase().valid('transcribe', 'openai').empty('').optional(),
  SPEECH_TO_TEXT_REGION: Joi.string().trim().empty('').optional(),
  /** Languages Amazon Transcribe chooses between, the likeliest first (default en-IN,hi-IN,ta-IN). */
  SPEECH_TO_TEXT_LANGUAGES: Joi.string().trim().empty('').optional(),
  SPEECH_TO_TEXT_API_KEY: Joi.string().trim().empty('').optional(),
  SPEECH_TO_TEXT_BASE_URL: Joi.string().uri().empty('').optional(),
  SPEECH_TO_TEXT_MODEL: Joi.string().trim().empty('').optional(),
  SPEECH_TO_TEXT_MAX_SECONDS: Joi.number().integer().min(5).max(900).empty('').optional(),
  /** What a minute of audio costs, in millionths of a dollar, for the AI allowance (default 6000, or 10000 with transcribe). */
  SPEECH_TO_TEXT_MICROS_PER_MINUTE: Joi.number().integer().min(0).empty('').optional(),
  /**
   * Questions spoken into the phone app, heard by the same service. Off unless "true": the app then shows no microphone. At most
   * SPEECH_APP_MAX_SECONDS each (default 30), as the person waits about as long as they spoke.
   */
  SPEECH_APP_ENABLED: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),
  SPEECH_APP_MAX_SECONDS: Joi.number().integer().min(5).max(120).empty('').optional(),
  /**
   * Voice replies to voice notes: Amazon Polly in the server's AWS account (the instance role needs polly:SynthesizeSpeech).
   * Off unless TTS_ENABLED=true. Kajal is the Indian English female neural voice.
   */
  TTS_ENABLED: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),
  TTS_VOICE: Joi.string().trim().empty('').optional(),
  TTS_REGION: Joi.string().trim().empty('').optional(),
  AI_MODEL: Joi.string().trim().default('deepseek-chat'),
  /** Optional backup for turns the main provider fails: Claude, with its own key (ANTHROPIC_API_KEY). */
  AI_FALLBACK_PROVIDER: Joi.string().trim().lowercase().valid('anthropic').empty('').optional(),
  AI_FALLBACK_MODEL: Joi.string().trim().empty('').optional(),
  /**
   * Who reads photos and PDFs attached in Ask AI (AI-3): kimi (photos only), nova or bedrock (Claude), all three in
   * Amazon Bedrock, for production; or anthropic (local testing only: refused unless NODE_ENV is development or test).
   * Unset = attachments are not read.
   */
  AI_VISION_PROVIDER: Joi.string().trim().lowercase().valid('kimi', 'nova', 'bedrock', 'anthropic').empty('').optional(),
  /** Model for photos and PDFs; defaults to in.moonshotai.kimi-k3 (kimi), apac.amazon.nova-pro-v1:0 (nova), anthropic.claude-opus-5-5 (bedrock), claude-opus-5-5 (anthropic). */
  AI_VISION_MODEL: Joi.string().trim().empty('').optional(),
  /**
   * Reading photos of notes, bills and lists (all optional). AI_READING_MODEL defaults to AI_VISION_MODEL; effort
   * defaults to high for Claude and to the model's own (the highest) for Kimi; at most AI_READING_MAX_IMAGES photos of
   * AI_READING_MAX_IMAGE_BYTES each per message; the photos are kept privately for AI_READING_RETENTION_DAYS and then
   * deleted (the text reading stays).
   */
  AI_READING_MODEL: Joi.string().trim().empty('').optional(),
  AI_READING_EFFORT: Joi.string().trim().lowercase().valid('low', 'medium', 'high', 'xhigh', 'max').empty('').optional(),
  AI_READING_MAX_TOKENS: Joi.number().integer().min(1_000).max(64_000).optional(),
  AI_READING_TIMEOUT_MS: Joi.number().integer().min(10_000).max(600_000).optional(),
  // Wait before the one retry after a failed reading call (milliseconds).
  AI_READING_RETRY_MS: Joi.number().integer().min(0).max(30_000).optional(),
  AI_READING_MAX_IMAGES: Joi.number().integer().min(1).max(10).optional(),
  AI_READING_MAX_IMAGE_BYTES: Joi.number().integer().min(1_000_000).max(30_000_000).optional(),
  AI_READING_RETENTION_DAYS: Joi.number().integer().min(1).max(365).optional(),
  /** Region of Claude in Amazon Bedrock; AWS_REGION when unset. Credentials come from the AWS chain (IAM role). */
  BEDROCK_REGION: Joi.string().trim().empty('').optional(),
  AI_REQUEST_TIMEOUT_MS: Joi.number().integer().min(5_000).max(300_000).default(60_000),
  AI_MAX_TOKENS: Joi.number().integer().min(256).max(64_000).default(2_048),
  AI_MAX_TOOL_ROUNDS: Joi.number().integer().min(1).max(20).default(6),
  AI_TOOL_TIMEOUT_MS: Joi.number().integer().min(1_000).max(60_000).default(5_000),
  AI_DAILY_REQUEST_LIMIT: Joi.number().integer().min(1).default(500),
  AI_MONTHLY_TOKEN_LIMIT: Joi.number().integer().min(1).default(5_000_000),
  /** Each person's monthly AI allowance in US cents, across every channel and company (500 = USD 5). */
  AI_USER_MONTHLY_COST_CENTS: Joi.number().integer().min(1).max(1_000_000).default(500),
  /** A person's monthly allowance by their workspace's plan, in US cents (defaults: Trial 100, Pro 300, Plus 500); a workspace's own allowance outranks it. */
  AI_ALLOWANCE_CENTS_TRIAL: Joi.number().integer().min(1).max(1_000_000).optional(),
  AI_ALLOWANCE_CENTS_PRO: Joi.number().integer().min(1).max(1_000_000).optional(),
  AI_ALLOWANCE_CENTS_PLUS: Joi.number().integer().min(1).max(1_000_000).optional(),
  /** enforce: refuse at 100%. shadow: count and log, refuse nothing (to check real costs before enforcing). */
  AI_USER_ALLOWANCE_MODE: Joi.string().trim().lowercase().valid('enforce', 'shadow').default('enforce'),
  /** Held for each question while it is answered, in micro-USD (150000 = USD 0.15, a heavy turn); also how far a turn may run past the allowance. */
  /**
   * progressive: assistant replies appear as they are written (where the assistant-streaming flag is on). buffered:
   * the reply appears whole once every check has passed; the panel still shows what the assistant is doing.
   */
  /** "false" sends every question to the model again (the WhatsApp greeting and help replies stay). */
  FREE_ANSWERS_ENABLED: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),
  /** Stored model answers: off, shadow (kept and measured, the model still answers; default) or enforce (served). */
  FREE_ANSWER_CACHE_MODE: Joi.string().trim().lowercase().valid('off', 'shadow', 'enforce').empty('').optional(),
  /** How close (cosine) a question must be to a stored one to get its answer. */
  FREE_ANSWER_MATCH: Joi.number().min(0.8).max(1).empty('').optional(),
  /** "false" matches word-for-word repeats only; otherwise Bedrock embeddings are used when a region is set. */
  AI_ANSWER_EMBEDDINGS: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),
  AI_EMBEDDING_MODEL: Joi.string().trim().empty('').optional(),
  AI_STREAM_MODE: Joi.string().trim().lowercase().valid('progressive', 'buffered').default('progressive'),
  AI_TURN_RESERVE_MICROS: Joi.number().integer().min(1_000).max(10_000_000).default(150_000),
  /**
   * At its start the API ends the assistant's questions that the last server left unanswered, so that they can be asked
   * again at once. "false" where more than one API process runs: one that starts would end what another is answering.
   */
  AI_END_UNFINISHED_ON_START: Joi.string().trim().lowercase().valid('true', 'false').empty('').optional(),
  /**
   * Prices for models the built-in table lacks, or corrections to it: JSON of model id to rates in micro-USD per
   * million tokens, e.g. {"deepseek.v3.2":{"input":620000,"output":1850000}}. A model without a price is not used.
   */
  AI_MODEL_PRICES: Joi.string()
    .trim()
    .empty('')
    .optional()
    .custom((value: string) => {
      parseModelPrices(value);
      return value;
    }, 'AI model prices'),

  RAZORPAY_KEY_ID: Joi.string().optional(),
  RAZORPAY_KEY_SECRET: Joi.string().optional(),
  /**
   * GST added on top of a subscription price once the new-pricing switch is on for a workspace (0 = none). Above 0
   * the server needs our GSTIN and state, and refuses to start without them.
   */
  SUBSCRIPTION_GST_PERCENT: Joi.number().min(0).max(40).default(0),
  /** Our GSTIN, printed on invoices and used to tell an in-state supply (CGST + SGST) from an inter-state one (IGST). */
  PLATFORM_GSTIN: Joi.string().trim().empty('').optional(),
  /** Our two-digit GST state code (for example 29 for Karnataka). */
  PLATFORM_STATE_CODE: Joi.string().trim().empty('').optional(),
  /** Legal name and address printed on invoices; the trading name when unset. */
  PLATFORM_LEGAL_NAME: Joi.string().trim().empty('').optional(),
  PLATFORM_ADDRESS: Joi.string().trim().empty('').optional(),
  /** SAC code of the subscription service on invoices (the CA confirms the code). */
  SUBSCRIPTION_SAC_CODE: Joi.string().trim().empty('').default('998431'),
  /** legacy: SINV-YYYYMM-NNNNN. fy: SDI/26-27/000123, a number series per financial year (16 characters at most). */
  SUBSCRIPTION_INVOICE_NUMBERING: Joi.string().trim().lowercase().valid('legacy', 'fy').default('legacy'),
  /** Demo: charge Plus at this INR amount (e.g. 5). Unset to restore ₹599/₹549 pricing. */
  BILLING_DEMO_PLUS_PRICE_INR: Joi.number().integer().min(1).optional(),

  BACKUP_FEATURE_ENABLED: Joi.boolean().truthy('true', '1').falsy('false', '0').default(true),
  BACKUP_STORAGE_DIR: Joi.string().default('./storage/backups'),
  BACKUP_ENCRYPTION_KEY: Joi.string().trim().empty('').optional(),
  GOOGLE_OAUTH_CLIENT_ID: Joi.string().trim().empty('').optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: Joi.string().trim().empty('').optional(),
  GOOGLE_OAUTH_REDIRECT_URI: Joi.string().uri().optional(),
  BACKUP_ENCRYPTION_KEYS: Joi.string().trim().empty('').optional(),
  BACKUP_ENCRYPTION_ACTIVE_KEY: Joi.string().trim().empty('').optional(),
}).custom((env: Record<string, unknown>) => {
  const problem = secretProblem(env) ?? backupKeyProblem(env) ?? otpProviderProblem(env) ?? mailTransportProblem(env) ?? mailFromProblem(env) ?? webLinkProblem(env) ?? gstConfigProblem(env);
  if (problem) throw new Error(problem);
  return env;
});

/** Values published in this repository (.env.example, CI) that must never sign production tokens. */
const PUBLISHED_SECRET = /replace_me|change_?me|ci_(?:jwt|refresh|cookie)_secret|your[-_]?secret|^(.)\1+$/i;

/**
 * Production refuses to start with a secret copied from the example or CI, or with the same
 * value for access and refresh tokens: anyone who has read the repository could sign tokens.
 */
export function secretProblem(env: Record<string, unknown>): string | null {
  if (env.NODE_ENV !== 'production') return null;
  for (const name of ['JWT_SECRET', 'REFRESH_SECRET', 'COOKIE_SECRET']) {
    const value = env[name];
    if (typeof value === 'string' && PUBLISHED_SECRET.test(value.trim())) {
      return `${name} is a placeholder from the example or CI configuration. Generate a random value: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`;
    }
  }
  if (typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.trim() === String(env.REFRESH_SECRET ?? '').trim()) {
    return 'JWT_SECRET and REFRESH_SECRET must be different values.';
  }
  return null;
}

/**
 * A known OTP code must never be a production verification mechanism: no override. A real
 * provider in production must be fully set up, or the server refuses to start (listing
 * everything that is missing), rather than failing on the first sign-in.
 */
export function otpProviderProblem(env: Record<string, unknown>): string | null {
  const provider = String(env.OTP_PROVIDER ?? '').trim().toLowerCase();
  if (env.NODE_ENV === 'production' && provider === 'dummy') {
    return 'OTP_PROVIDER=dummy is for local development only and cannot run in production. Configure a real provider or leave OTP_PROVIDER unset (the trial stays off).';
  }
  if (env.NODE_ENV === 'production' && provider === 'aws-sms') {
    const { problems } = readAwsSmsConfig(env);
    if (problems.length) return `OTP_PROVIDER=aws-sms is not fully set up: ${problems.join('; ')}.`;
  }
  return null;
}

/**
 * B1.3: production refuses to start without a usable backup key ring, because
 * every tenant backup is encrypted with it (and scheduled backups would fail
 * silently every night). Off only when BACKUP_FEATURE_ENABLED is false.
 */
export function backupKeyProblem(env: Record<string, unknown>): string | null {
  if (env.NODE_ENV !== 'production' || env.BACKUP_FEATURE_ENABLED === false) return null;
  const raw = typeof env.BACKUP_ENCRYPTION_KEYS === 'string' ? env.BACKUP_ENCRYPTION_KEYS : '';
  const active = typeof env.BACKUP_ENCRYPTION_ACTIVE_KEY === 'string' ? env.BACKUP_ENCRYPTION_ACTIVE_KEY : '';
  if (!raw || !active) return 'Production needs BACKUP_ENCRYPTION_KEYS and BACKUP_ENCRYPTION_ACTIVE_KEY (or BACKUP_FEATURE_ENABLED=false).';
  let keys: unknown;
  try {
    keys = JSON.parse(raw);
  } catch {
    return 'BACKUP_ENCRYPTION_KEYS must be a JSON object of key id to base64 key.';
  }
  const key = keys && typeof keys === 'object' ? (keys as Record<string, unknown>)[active] : undefined;
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(key)) {
    return 'BACKUP_ENCRYPTION_ACTIVE_KEY must name a 256-bit base64 key in BACKUP_ENCRYPTION_KEYS.';
  }
  return null;
}

/** Charging GST needs our GSTIN and state: an invoice without them is not a tax invoice. */
export function gstConfigProblem(env: Record<string, unknown>): string | null {
  const percent = Number(env.SUBSCRIPTION_GST_PERCENT ?? 0);
  const gstin = typeof env.PLATFORM_GSTIN === 'string' ? env.PLATFORM_GSTIN.trim() : '';
  const state = typeof env.PLATFORM_STATE_CODE === 'string' ? env.PLATFORM_STATE_CODE.trim() : '';
  if (gstin && !isValidGstin(gstin)) return 'PLATFORM_GSTIN is not a valid GSTIN.';
  if (state && !isGstStateCode(state)) return 'PLATFORM_STATE_CODE is not a GST state code.';
  if (gstin && state && gstin.slice(0, 2) !== state) return 'PLATFORM_STATE_CODE does not match the state in PLATFORM_GSTIN.';
  if (percent > 0 && (!gstin || !state)) {
    return 'SUBSCRIPTION_GST_PERCENT is above 0, so PLATFORM_GSTIN and PLATFORM_STATE_CODE must be set.';
  }
  return null;
}
