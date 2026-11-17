const KEY = 'signup-attribution';
const FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;

/**
 * Remembers how a visitor arrived (utm_* parameters and the referring site) for the
 * sign-up that may follow on another page. Session storage only; the server keeps just
 * these known fields. Never asks the person anything.
 */
export function captureAttribution(location: Location = window.location, referrer = document.referrer): void {
  try {
    const params = new URLSearchParams(location.search);
    const found: Record<string, string> = {};
    for (const field of FIELDS) {
      const value = params.get(field);
      if (value) found[field] = value.slice(0, 200);
    }
    if (referrer && !referrer.startsWith(location.origin)) found.referrer = referrer.slice(0, 200);
    if (!Object.keys(found).length) return;
    found.landing_path = location.pathname.slice(0, 200);
    sessionStorage.setItem(KEY, JSON.stringify(found));
  } catch {
    // Storage blocked (private mode): sign-up works without attribution.
  }
}

export function readAttribution(): Record<string, string> | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : undefined;
  } catch {
    return undefined;
  }
}
