/**
 * Rules for the name part of a workspace address (name@WORKSPACE_MAIL_DOMAIN).
 *
 * Every workspace sends in the platform's name, so a name must not read as the platform, a
 * mail-system role, a bank, a payment service, a government body or a well-known brand:
 * mail from such an address would be believed by people who should not believe it.
 */

export const WORKSPACE_MAIL_NAME_MIN = 3;
export const WORKSPACE_MAIL_NAME_MAX = 30;

/** Roles and system words: refused when the name, without dots and hyphens, is exactly one. */
const RESERVED_WORDS = new Set([
  'admin', 'administrator', 'root', 'system', 'sysadmin', 'superuser', 'owner', 'ceo', 'cfo', 'director',
  'support', 'help', 'helpdesk', 'service', 'care', 'customercare', 'customerservice', 'feedback',
  'billing', 'accounts', 'account', 'finance', 'payments', 'payment', 'invoice', 'invoices', 'refund', 'refunds',
  'office', 'info', 'contact', 'hello', 'team', 'staff', 'hr', 'jobs', 'careers', 'legal', 'compliance', 'privacy',
  'security', 'abuse', 'postmaster', 'hostmaster', 'webmaster', 'mailerdaemon', 'bounce', 'bounces',
  'noreply', 'donotreply', 'notifications', 'notification', 'alerts', 'alert', 'news', 'newsletter', 'marketing',
  'sales', 'orders', 'order', 'verify', 'verification', 'otp', 'login', 'signin', 'password', 'update', 'updates',
  'mail', 'email', 'smtp', 'imap', 'pop', 'dns', 'www', 'web', 'api', 'ftp', 'test', 'testing', 'demo', 'example',
  'null', 'undefined', 'none', 'anonymous', 'everyone', 'all', 'official', 'bank', 'banking', 'tax', 'taxes',
]);

/**
 * Protected names. A long one (4+ letters) is refused at the start of a name or as one of
 * its dot/hyphen-separated parts; a short one only as a whole part, so "bobby" and "gstar"
 * stay available while "sbi", "sbi.loans" and "hdfcbank" do not.
 */
const PROTECTED_NAMES = [
  // The platform itself.
  'softdigit', 'softdigitims', 'retailims',
  // Banks and regulators.
  'sbi', 'rbi', 'pnb', 'bob', 'hdfc', 'icici', 'axis', 'axisbank', 'kotak', 'yesbank', 'idfc', 'idbi', 'indusind',
  'canara', 'unionbank', 'bankofbaroda', 'bankofindia', 'federalbank', 'statebank', 'sebi', 'irdai', 'nabard', 'lic',
  // Payments.
  'upi', 'npci', 'bhim', 'paytm', 'phonepe', 'gpay', 'googlepay', 'razorpay', 'cashfree', 'payu', 'paypal', 'stripe',
  'visa', 'mastercard', 'rupay', 'amex',
  // Government and tax.
  'gst', 'gstn', 'gstin', 'cbic', 'cbdt', 'incometax', 'uidai', 'aadhaar', 'epfo', 'esic', 'irctc', 'govt', 'gov',
  'government', 'police', 'court', 'customs',
  // Well-known brands.
  'google', 'gmail', 'microsoft', 'outlook', 'office365', 'apple', 'icloud', 'amazon', 'aws', 'flipkart', 'meta',
  'facebook', 'instagram', 'whatsapp', 'twitter', 'linkedin', 'youtube', 'netflix', 'zoho', 'tally', 'quickbooks',
  'shopify', 'airtel', 'jio', 'vodafone', 'bsnl', 'tata', 'reliance', 'adani', 'infosys', 'wipro',
];

export type WorkspaceMailNameProblem = 'length' | 'characters' | 'reserved';

const MESSAGES: Record<WorkspaceMailNameProblem, string> = {
  length: `Use ${WORKSPACE_MAIL_NAME_MIN} to ${WORKSPACE_MAIL_NAME_MAX} characters.`,
  characters: 'Use lowercase letters and numbers, starting with a letter. A dot or hyphen may separate words.',
  reserved: 'This name is not available. Choose a name based on your own business name.',
};

export function workspaceMailNameMessage(problem: WorkspaceMailNameProblem): string {
  return MESSAGES[problem];
}

/** Lowercase and trimmed: the form a name is stored and compared in. */
export function normalizeWorkspaceMailName(raw: string): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** Why `name` (already normalized) cannot be used, or null when it can. Uniqueness is the database's job. */
export function workspaceMailNameProblem(name: string): WorkspaceMailNameProblem | null {
  if (name.length < WORKSPACE_MAIL_NAME_MIN || name.length > WORKSPACE_MAIL_NAME_MAX) return 'length';
  // A letter first, letters or digits last, single dots or hyphens between words.
  if (!/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(name)) return 'characters';

  const joined = name.replace(/[.-]/g, '');
  const parts = name.split(/[.-]/);
  if (RESERVED_WORDS.has(joined)) return 'reserved';
  for (const brand of PROTECTED_NAMES) {
    if (parts.includes(brand) || joined === brand) return 'reserved';
    if (brand.length >= 4 && (joined.startsWith(brand) || parts.some((part) => part.startsWith(brand)))) return 'reserved';
  }
  return null;
}

/**
 * A starting suggestion from the company name: its letters and digits, lowercase. Empty when
 * nothing usable is left (a name in another script, or one that is itself protected).
 */
export function suggestWorkspaceMailName(companyName: string): string {
  const words = String(companyName ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !['pvt', 'private', 'ltd', 'limited', 'llp', 'inc', 'co', 'company', 'and', 'the'].includes(word));
  let candidate = words.join('').replace(/^[0-9]+/, '').slice(0, WORKSPACE_MAIL_NAME_MAX);
  if (candidate.length < WORKSPACE_MAIL_NAME_MIN) candidate = '';
  return candidate && !workspaceMailNameProblem(candidate) ? candidate : '';
}
