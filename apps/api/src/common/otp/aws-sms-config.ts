/**
 * Settings for text-message codes through AWS End User Messaging SMS (mobile roadmap A7).
 *
 * India requires every message to name the DLT-registered entity and template and to match the
 * registered template text exactly (carriers drop anything else). Each purpose has its own
 * registered template (user decision): sign-in, adding a number, sign-up and the free trial.
 * The template text holds the code as `{code}`; it is replaced and nothing else is changed.
 * The keys are a separate, send-only IAM user (not the storage keys). Since April 2025 AWS
 * sends to India over local routes only from Mumbai (ap-south-1) or Hyderabad (ap-south-2).
 */

export const SMS_PURPOSES = ['SIGN_IN', 'LINK', 'SIGN_UP', 'TRIAL'] as const;
export type SmsPurpose = (typeof SMS_PURPOSES)[number];
export const AWS_SMS_REGIONS = ['ap-south-1', 'ap-south-2'] as const;
export const CODE_PLACEHOLDER = '{code}';

export type AwsSmsConfig = {
  region: (typeof AWS_SMS_REGIONS)[number];
  accessKeyId: string;
  secretAccessKey: string;
  senderId: string;
  entityId: string;
  configurationSet: string | null;
  templates: Record<SmsPurpose, { templateId: string; text: string }>;
};

/** Environment variable names, for messages and the example file. */
export const AWS_SMS_ENV = {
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
  const region = need(AWS_SMS_ENV.region);
  if (region && !AWS_SMS_REGIONS.includes(region as AwsSmsConfig['region'])) {
    problems.push(`${AWS_SMS_ENV.region} must be ap-south-1 (Mumbai) or ap-south-2 (Hyderabad), the regions AWS uses for local India routes`);
  }
  const accessKeyId = need(AWS_SMS_ENV.accessKeyId);
  const secretAccessKey = need(AWS_SMS_ENV.secretAccessKey);
  const senderId = need(AWS_SMS_ENV.senderId);
  if (senderId && !/^[A-Za-z]{6}$/.test(senderId)) problems.push(`${AWS_SMS_ENV.senderId} must be the 6-letter DLT header (e.g. SFTDGT)`);
  const entityId = need(AWS_SMS_ENV.entityId);
  if (entityId && !/^\d{10,25}$/.test(entityId)) problems.push(`${AWS_SMS_ENV.entityId} must be the numeric DLT entity (PE) ID`);
  const templates = {} as AwsSmsConfig['templates'];
  for (const purpose of SMS_PURPOSES) {
    const templateId = need(AWS_SMS_ENV.templateId(purpose));
    if (templateId && !/^\d{10,25}$/.test(templateId)) problems.push(`${AWS_SMS_ENV.templateId(purpose)} must be the numeric DLT template ID`);
    const text = need(AWS_SMS_ENV.text(purpose));
    if (text) {
      const count = text.split(CODE_PLACEHOLDER).length - 1;
      if (count !== 1) problems.push(`${AWS_SMS_ENV.text(purpose)} must contain ${CODE_PLACEHOLDER} exactly once (where the registered template has its variable)`);
      if (text.length > 300) problems.push(`${AWS_SMS_ENV.text(purpose)} is longer than 300 characters`);
    }
    templates[purpose] = { templateId, text };
  }
  if (problems.length) return { config: null, problems };
  return {
    config: {
      region: region as AwsSmsConfig['region'], accessKeyId, secretAccessKey, senderId: senderId.toUpperCase(), entityId,
      configurationSet: read(env, AWS_SMS_ENV.configurationSet) || null, templates,
    },
    problems,
  };
}

/** The message for one purpose: the registered text with the code in place of `{code}`. */
export function smsText(config: AwsSmsConfig, purpose: SmsPurpose, code: string): string {
  return config.templates[purpose].text.replace(CODE_PLACEHOLDER, code);
}
