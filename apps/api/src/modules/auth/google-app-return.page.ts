import type { Response } from 'express';

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** No scripts, nothing loaded from elsewhere, never framed. */
const PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * The small page the phone's browser tab shows at the end of a phone app Google sign-in
 * (mobile A8). It opens the app straight away and keeps a button for browsers that only open
 * an app after a tap. `appUrl` is null when there is nowhere safe to send the person (an
 * expired begin link): the page then only says to go back to the app.
 */
export function sendAppReturnPage(res: Response, status: number, view: { title: string; message: string; appUrl: string | null; button?: string }) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', PAGE_POLICY);
  res.setHeader('X-Frame-Options', 'DENY');
  const url = view.appUrl ? escapeHtml(view.appUrl) : null;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${url ? `<meta http-equiv="refresh" content="0;url=${url}">` : ''}
<title>${escapeHtml(view.title)}</title>
</head>
<body style="margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;">
<main style="max-width:420px;margin:0 auto;padding:48px 24px;text-align:center;">
<h1 style="font-size:22px;margin:0 0 12px;">${escapeHtml(view.title)}</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px;color:#334155;">${escapeHtml(view.message)}</p>
${url ? `<a href="${url}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#2563eb;color:#fff;text-decoration:none;font-weight:600;font-size:16px;">${escapeHtml(view.button ?? 'Back to the app')}</a>` : ''}
</main>
</body>
</html>`;
  return res.status(status).type('html').send(html);
}

/** Adds the one-time code or the error to the app address. */
export function appReturnUrl(base: string, params: Record<string, string>) {
  const query = new URLSearchParams(params).toString();
  return `${base}${base.includes('?') ? '&' : '?'}${query}`;
}
