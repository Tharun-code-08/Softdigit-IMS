/** Clicks and keys count, requests do not: loading in the background keeps nobody signed in, and HR not open. */
let lastInteraction = Date.now();
if (typeof window !== 'undefined') {
  const touch = () => {
    lastInteraction = Date.now();
  };
  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(event, touch, { capture: true, passive: true });
  }
}

/** Milliseconds since the user last clicked, typed, scrolled or touched. */
export function idleMs(now = Date.now()): number {
  return Math.max(0, now - lastInteraction);
}
