/**
 * The web addresses a chat box works on, as a header can hold them: the protocol, the host and a port, nothing else. They
 * go into `frame-ancestors`, so anything that is not plainly such an address is refused.
 */
export function siteAddress(typed: string): string | null {
  const text = typed.trim().toLowerCase();
  const full = /^https?:\/\//.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(full);
  } catch {
    return null;
  }
  const plain = url.username === '' && url.password === '' && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(url.hostname) && (url.hostname.includes('.') || url.hostname === 'localhost');
  return plain ? url.origin : null;
}

/** White or black, whichever can be read on this colour. */
export function textOn(colour: string): '#ffffff' | '#000000' {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179 ? '#000000' : '#ffffff';
}
