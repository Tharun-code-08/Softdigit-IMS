/**
 * Writes every email the API sends, with sample data, to HTML files you can open in a browser.
 *
 *   npm run mail:preview                 -> tmp/mail-preview/
 *   npm run mail:preview -- <folder>     -> that folder
 *
 * Each email gets <id>.html (what the inbox shows) and <id>.txt (the plain-text part, with the subject on
 * the first line). index.html links them all. Nothing is sent.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { emailLogoUrl } from '../src/common/mail/design/brand';
import { EMAIL_PREVIEWS } from '../src/common/mail/design/previews';
import { escapeHtml } from '../src/common/mail/escape-html';

const outDir = resolve(process.argv[2] ?? join(__dirname, '..', 'tmp', 'mail-preview'));
mkdirSync(outDir, { recursive: true });

// The logo lives on the web app's host; before it is deployed, previews use the local copy instead.
const localLogo = join(__dirname, '..', '..', 'web', 'public', 'email', 'logo.png');
const useLocalLogo = existsSync(localLogo);
if (useLocalLogo) copyFileSync(localLogo, join(outDir, 'logo.png'));

const rows: string[] = [];
for (const preview of EMAIL_PREVIEWS) {
  const { subject, text, html } = preview.render();
  writeFileSync(join(outDir, `${preview.id}.html`), useLocalLogo ? html.split(emailLogoUrl()).join('logo.png') : html, 'utf8');
  writeFileSync(join(outDir, `${preview.id}.txt`), `Subject: ${subject}\n\n${text}\n`, 'utf8');
  rows.push(
    `<tr><td>${escapeHtml(preview.kind)}</td><td><a href="${escapeHtml(preview.id)}.html">${escapeHtml(preview.label)}</a></td><td>${escapeHtml(subject)}</td><td><a href="${escapeHtml(preview.id)}.txt">text</a></td></tr>`,
  );
}

writeFileSync(
  join(outDir, 'index.html'),
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>SoftdigitIMS email previews</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:32px;color:#0F172A}table{border-collapse:collapse}td,th{border:1px solid #E2E8F0;padding:8px 12px;text-align:left}th{background:#F8FAFC}</style>
</head><body><h1>SoftdigitIMS email previews</h1><p>${EMAIL_PREVIEWS.length} emails, sample data, nothing sent.</p>
<table><tr><th>Kind</th><th>Email</th><th>Subject</th><th>Plain text</th></tr>${rows.join('')}</table></body></html>`,
  'utf8',
);

console.log(`Wrote ${EMAIL_PREVIEWS.length} email previews to ${outDir}`);
