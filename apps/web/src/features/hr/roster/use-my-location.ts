import { useRef, useState } from 'react';

export type LocationNote = { tone: 'success' | 'warning' | 'danger'; title: string; message: string };

/** Worse than this, the spot may be outside the shop's own radius. */
const INEXACT_METRES = 100;

const NOT_FOUND: LocationNote = { tone: 'danger', title: 'The location was not found', message: 'Switch on the location of this device and try again, or type the numbers.' };
const REFUSED: LocationNote = { tone: 'danger', title: 'The browser may not use the location', message: 'Allow the location for this website in the browser, or type the numbers.' };
const NOT_POSSIBLE: LocationNote = { tone: 'danger', title: 'This browser cannot tell the location', message: 'Open this page on a phone in the shop, or type the numbers.' };

function foundNote(accuracy: number): LocationNote {
  const metres = Math.round(accuracy);
  return accuracy > INEXACT_METRES
    ? { tone: 'warning', title: `This is only exact to about ${metres} m`, message: 'Check it on a map before you save, or try again on a phone in the shop.' }
    : { tone: 'success', title: 'Location filled in', message: `Exact to about ${metres} m. It counts once you save.` };
}

/**
 * False when the site's own `Permissions-Policy` header forbids the location: the browser then refuses without asking
 * anybody. Where the browser cannot tell, the button stays and a refusal is explained.
 */
const mayAsk = () => (document as { featurePolicy?: { allowsFeature: (feature: string) => boolean } }).featurePolicy?.allowsFeature('geolocation') ?? true;

/** Asks the browser where it is, only when `find` is called, and keeps what came of it in words. */
export function useMyLocation(onFound: (latitude: number, longitude: number) => void) {
  const [finding, setFinding] = useState(false);
  const [note, setNote] = useState<LocationNote | null>(null);
  const attempt = useRef(0);

  function find() {
    const mine = ++attempt.current;
    const end = (next: LocationNote) => { setFinding(false); setNote(next); };
    if (!navigator.geolocation) {
      end(NOT_POSSIBLE);
      return;
    }
    setFinding(true);
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (mine !== attempt.current) return;
        onFound(coords.latitude, coords.longitude);
        end(foundNote(coords.accuracy));
      },
      (error) => { if (mine === attempt.current) end(error.code === error.PERMISSION_DENIED ? REFUSED : NOT_FOUND); },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  }

  /** Stops waiting: an answer that still comes is not used. */
  function forget() {
    attempt.current++;
    setFinding(false);
  }

  return { mayAsk: mayAsk(), find, forget, finding, note };
}
