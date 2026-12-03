/**
 * Content of the public Security page (/security).
 *
 * Every claim here must be backed by evidence in docs/trust/ (see docs/trust/README.md). Only mark an item
 * `done` once the evidence exists; when a new report lands, update its row and LAST_REVIEWED.
 */

export const TRUST_LAST_REVIEWED = '3 December 2026';
export const TRUST_CONTACT_EMAIL = 'office@softdigitconsulting.com';

export type TrustStatus = 'done' | 'in-progress' | 'planned';

export interface TrustEvidence {
  title: string;
  status: TrustStatus;
  /** When it was done, or the target, in plain words. */
  when: string;
  detail: string;
}

export const TRUST_EVIDENCE: TrustEvidence[] = [
  {
    title: 'Backup restore drill',
    status: 'done',
    when: '3 December 2026',
    detail:
      'A fresh backup taken by our production backup script was restored into an empty database and every table ' +
      'was compared row by row: no differences. A 637 MB test database (our production schema with synthetic ' +
      'data) came back in under 10 seconds.',
  },
  {
    title: 'OWASP ASVS 5.0 Level 1 self-assessment',
    status: 'in-progress',
    when: 'Assessed 3 December 2026',
    detail:
      'All 70 Level 1 requirements of the OWASP Application Security Verification Standard reviewed against the ' +
      'source code. The highest-risk findings were fixed the same week; the remaining items are in progress. The ' +
      'summary is available to customers on request.',
  },
  {
    title: 'Independent penetration test (VAPT)',
    status: 'planned',
    when: 'Next',
    detail:
      'A vulnerability assessment and penetration test of the web app and API by a CERT-In empanelled auditor, ' +
      'with a retest. The summary and closure certificate will be published here.',
  },
  {
    title: 'TLS and security header scans',
    status: 'in-progress',
    when: 'Scanned 3 December 2026',
    detail:
      'Qualys SSL Labs and Mozilla HTTP Observatory scans of every public host, repeated after each change. ' +
      'Older TLS versions are being switched off at our edge.',
  },
];

export interface TrustControl {
  title: string;
  body: string;
}

export const TRUST_CONTROLS: TrustControl[] = [
  {
    title: 'Each business is walled off',
    body:
      'Every table that holds business data is protected by PostgreSQL row-level security tied to the signed-in ' +
      'company, with permission checks in the application as a second layer. An automated test fails if a table ' +
      'is ever added without that protection.',
  },
  {
    title: 'Strong sign-in',
    body:
      'Passwords are hashed with bcrypt, and well-known passwords are refused. Two-step verification is available ' +
      'to everyone and required for owners, administrators and accountants. Sign-in is rate limited with account ' +
      'lockout, signing out ends the session at once, and stolen refresh tokens are detected and revoked.',
  },
  {
    title: 'Least privilege',
    body:
      'Role-based permissions are re-checked from the database on every request, so a removed user or a changed ' +
      'role takes effect immediately. Security-relevant actions are written to an audit log.',
  },
  {
    title: 'Encryption',
    body:
      'All traffic uses HTTPS with HSTS. Integration credentials and other secrets are encrypted with AES-256-GCM ' +
      'using per-secret keys.',
  },
  {
    title: 'Safe file and data handling',
    body:
      'Uploads are checked by their content, not just their name, and stored under random names. Spreadsheet ' +
      'exports are protected against formula injection, and outbound webhooks cannot reach internal networks.',
  },
  {
    title: 'Secure development',
    body:
      'Every change goes through a pull request and must pass linting, type checks and automated tests against ' +
      'a real database. Dependency updates arrive automatically every week (Dependabot), and a build fails if a ' +
      'production dependency has a known high or critical vulnerability.',
  },
];
