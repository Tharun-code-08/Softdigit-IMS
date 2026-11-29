/**
 * Settings for text-message codes through AWS End User Messaging SMS (mobile roadmap A7).
 *
 * Two routes reach Indian numbers (OTP_SMS_ROUTE):
 * - `dlt` (default), local routes. India requires every message to name the DLT-registered
 *   entity and template and to match the registered template text exactly (carriers drop
 *   anything else). Each purpose has its own registered template (user decision): sign-in,
 *   adding a number, sign-up and the free trial. AWS sends over local routes only from Mumbai
 *   (ap-south-1) or Hyderabad (ap-south-2).
 * - `ildo`, international routes, which is what AWS uses for India when a message names no
 *   sender ID. No DLT registration, entity or template IDs; the message arrives from a shared
 *   short code and costs more per message. Any AWS Region that has the service can send.
 * The text holds the code as `{code}`; it is replaced and nothing else is changed.
 * The keys are a separate, send-only IAM user (not the storage keys). With both left empty the
 * server's own AWS role signs the requests.
 */

export const SMS_PURPOSES = ['SIGN_IN', 'LINK', 'SIGN_UP', 'TRIAL'] as const;
export type SmsPurpose = (typeof SMS_PURPOSES)[number];
export const AWS_SMS_REGIONS = ['ap-south-1', 'ap-south-2'] as const;
export const SMS_ROUTES = ['dlt', 'ildo'] as const;
export type SmsRoute = (typeof SMS_ROUTES)[number];
export const CODE_PLACEHOLDER = '{code}';

export type AwsSmsConfig = {
  route: SmsRoute;
  region: string;
  /** Both null: the server's own AWS role signs the requests. */
  accessKeyId: string | null;
  secretAccessKey: string | null;
  /** The DLT header, entity and template IDs are null on the ILDO route. */
  senderId: string | null;
  entityId: string | null;
  configurationSet: string | null;
  templates: Record<SmsPurpose, { templateId: string | null; text: string }>;
};

/** Environment variable names, for messages and the example file. */
export const AWS_SMS_ENV = {
  route: 'OTP_SMS_ROUTE',
  region: 'OTP_AWS_REGION',
  accessKeyId: 'OTP_AWS_ACCESS_KEY_ID',
  secretAccessKey: 'OTP_AWS_SECRET_ACCESS_KEY',
  senderId: 'OTP_SMS_SENDER_ID',
  entityId: 'OTP_DLT_ENTITY_ID',
  configurationSet: 'OTP_SMS_CONFIGURATION_SET',
  templateId: (p: SmsPurpose) => `OTP_DLT_TEMPLATE_ID_${p}`,
  text: (p: SmsPurpose) => `OTP_SMS_TEXT_${p}`,
} as const;

const read = (env: Record<string, unknown>, name: string) => {
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
};

/**
 * Reads and checks the settings. Returns every problem at once, so a wrong production setup
 * says everything that is missing in one message instead of one restart per mistake.
 */
export function readAwsSmsConfig(env: Record<string, unknown>): { config: AwsSmsConfig | null; problems: string[] } {
  const problems: string[] = [];
  const need = (name: string) => {
    const value = read(env, name);
    if (!value) problems.push(`${name} is not set`);
    return value;
  };
  const route = (read(env, AWS_SMS_ENV.route).toLowerCase() || 'dlt') as SmsRoute;
  if (!SMS_ROUTES.includes(route)) {
    problems.push(`${AWS_SMS_ENV.route} must be dlt (local routes, DLT registered) or ildo (international routes, no DLT)`);
  }
  // Anything but ildo is checked as the DLT route: a typo must not quietly drop the DLT values.
  const dlt = route !== 'ildo';
  const region = need(AWS_SMS_ENV.region);
  if (region && dlt && !(AWS_SMS_REGIONS as readonly string[]).includes(region)) {
    problems.push(`${AWS_SMS_ENV.region} must be ap-south-1 (Mumbai) or ap-south-2 (Hyderabad), the regions AWS uses for local India routes`);
  }
  if (region && !dlt && !/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) problems.push(`${AWS_SMS_ENV.region} must be an AWS Region name (e.g. ap-south-1)`);
  const accessKeyId = read(env, AWS_SMS_ENV.accessKeyId);
  const secretAccessKey = read(env, AWS_SMS_ENV.secretAccessKey);
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    problems.push(`${AWS_SMS_ENV.accessKeyId} and ${AWS_SMS_ENV.secretAccessKey} must be set together (or both left empty to use the server's own AWS role)`);
  }
  const senderId = dlt ? need(AWS_SMS_ENV.senderId) : '';
  if (senderId && !/^[A-Za-z]{6}$/.test(senderId)) problems.push(`${AWS_SMS_ENV.senderId} must be the 6-letter DLT header (e.g. SFTDGT)`);
  const entityId = dlt ? need(AWS_SMS_ENV.entityId) : '';
  if (entityId && !/^\d{10,25}$/.test(entityId)) problems.push(`${AWS_SMS_ENV.entityId} must be the numeric DLT entity (PE) ID`);
  const templates = {} as AwsSmsConfig['templates'];
  for (const purpose of SMS_PURPOSES) {
    const templateId = dlt ? need(AWS_SMS_ENV.templateId(purpose)) : '';
    if (templateId && !/^\d{10,25}$/.test(templateId)) problems.push(`${AWS_SMS_ENV.templateId(purpose)} must be the numeric DLT template ID`);
    const text = need(AWS_SMS_ENV.text(purpose));
    if (text) {
      const count = text.split(CODE_PLACEHOLDER).length - 1;
      if (count !== 1) problems.push(`${AWS_SMS_ENV.text(purpose)} must contain ${CODE_PLACEHOLDER} exactly once (where the code goes)`);
      if (text.length > 300) problems.push(`${AWS_SMS_ENV.text(purpose)} is longer than 300 characters`);
    }
    templates[purpose] = { templateId: templateId || null, text };
  }
  if (problems.length) return { config: null, problems };
  return {
    config: {
      route, region, accessKeyId: accessKeyId || null, secretAccessKey: secretAccessKey || null,
      senderId: senderId ? senderId.toUpperCase() : null, entityId: entityId || null,
      configurationSet: read(env, AWS_SMS_ENV.configurationSet) || null, templates,
    },
    problems,
  };
}

/** The message for one purpose: its text with the code in place of `{code}`. */
export function smsText(config: AwsSmsConfig, purpose: SmsPurpose, code: string): string {
  return config.templates[purpose].text.replace(CODE_PLACEHOLDER, code);
}
