import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Glyph, type GlyphName } from './LandingIcons';

/** Keyframes the integrations use. Scoped by name, so they cannot clash with the app's. */
export const LANDING_KEYFRAMES = `
@keyframes lp-halo { 0% { transform: scale(1); opacity: .45; } 100% { transform: scale(1.7); opacity: 0; } }
@keyframes lp-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes lp-flow { from { background-position: 0 0; } to { background-position: 24px 0; } }
`;

type Tool = { name: string; icon: GlyphName };

/** Where each tool lands on a narrow screen: a ring around the product, in px from the middle. */
const RING: [number, number][] = [
  [-118, -150],
  [-128, 0],
  [-118, 150],
  [118, -150],
  [128, 0],
  [118, 150],
];

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * The product in the middle and the tools it works with. When the section comes into view the
 * tools spread out from behind the product on their own and the lines that join them draw in;
 * after that the tools float gently and the lines keep flowing. People who ask for less motion
 * see everything in place, standing still.
 */
export function IntegrationSpread({ tools, heading, note }: { tools: Tool[]; heading: ReactNode; note: string }) {
  const stage = useRef<HTMLDivElement | null>(null);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const wide = useMediaQuery('(min-width: 1024px)');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const el = stage.current;
    if (!el || reduced || typeof IntersectionObserver === 'undefined') {
      setOpen(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setOpen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [reduced]);

  // Three tools on each side of the product. On a wide screen they line up in a row, spaced by
  // --gap; on a narrow one they make a ring.
  const place = (i: number): { x: string; y: string; length: string; angle: number } => {
    if (wide) {
      const side = i < tools.length / 2 ? -1 : 1;
      const step = side < 0 ? tools.length / 2 - i : i - tools.length / 2 + 1;
      const distance = `(var(--gap) * ${step} + 24px)`;
      return { x: `calc(${distance} * ${side})`, y: '0px', length: `calc${distance}`, angle: side < 0 ? 180 : 0 };
    }
    const [x, y] = RING[i % RING.length];
    return { x: `${x}px`, y: `${y}px`, length: `${Math.round(Math.hypot(x, y))}px`, angle: (Math.atan2(y, x) * 180) / Math.PI };
  };

  // The tools nearest the product move first.
  const order = (i: number) => (wide ? Math.abs(i - (tools.length - 1) / 2) : i % (tools.length / 2));
  const timing = (i: number, ms: number) => `${ms}ms ${EASE} ${150 + order(i) * 140}ms`;

  return (
    <section aria-labelledby="integrations-heading" className="px-4 py-20 sm:px-6 sm:py-28">
      <div className="mx-auto flex max-w-6xl flex-col items-center text-center">
        {heading}
        <div ref={stage} className="relative mt-10 h-[460px] w-full [--gap:132px] lg:mt-14 lg:h-56 xl:[--gap:160px]">
          {/* The lines from the product to each tool. */}
          {tools.map((tool, i) => {
            const at = place(i);
            return (
              <span
                key={`line-${tool.name}`}
                aria-hidden
                className="absolute left-1/2 top-1/2 h-0.5 origin-left motion-safe:animate-[lp-flow_1.2s_linear_infinite]"
                style={{
                  width: open ? at.length : '0px',
                  transform: `rotate(${at.angle}deg)`,
                  backgroundImage: 'repeating-linear-gradient(90deg, rgba(23,62,115,0.3) 0 8px, transparent 8px 12px)',
                  backgroundSize: '24px 2px',
                  transition: reduced ? 'none' : `width ${timing(i, 900)}`,
                }}
              />
            );
          })}

          <ul className="contents">
            {tools.map((tool, i) => {
              const at = place(i);
              const style: CSSProperties = {
                transform: open ? `translate(-50%, -50%) translate(${at.x}, ${at.y})` : 'translate(-50%, -50%) scale(0.6)',
                opacity: open ? 1 : 0,
                transition: reduced ? 'none' : `transform ${timing(i, 1000)}, opacity ${timing(i, 600)}`,
              };
              return (
                <li key={tool.name} className="absolute left-1/2 top-1/2 w-24 sm:w-28" style={style}>
                  {/* Each tool floats on its own beat once it has arrived. */}
                  <div
                    className="flex flex-col items-center gap-2.5 motion-safe:animate-[lp-float_4s_ease-in-out_infinite]"
                    style={{ animationDelay: `${-i * 0.7}s` }}
                  >
                    <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white text-[#173e73] shadow-[0_14px_30px_-20px_rgba(15,23,42,0.5)] ring-1 ring-slate-200 sm:h-20 sm:w-20" aria-hidden>
                      <Glyph name={tool.icon} className="h-7 w-7 sm:h-8 sm:w-8" />
                    </span>
                    <span className="text-[13px] font-medium text-slate-700 sm:text-sm">{tool.name}</span>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* The product stays put in the middle. */}
          <div className="absolute left-1/2 top-1/2 z-10 flex w-32 -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2.5">
            <span className="relative flex h-24 w-24 items-center justify-center rounded-3xl bg-white shadow-[0_24px_50px_-24px_rgba(23,62,115,0.6)] ring-2 ring-[#173e73] sm:h-28 sm:w-28">
              <span className="absolute inset-0 rounded-3xl ring-2 ring-[#2d2bb8]/40 motion-safe:animate-[lp-halo_2.4s_ease-out_infinite]" aria-hidden />
              <img loading="lazy" decoding="async" src="/favicon.svg" alt="" className="h-12 w-12 sm:h-14 sm:w-14" />
            </span>
            <span className="text-sm font-semibold text-[#173e73]">SoftdigitIMS</span>
          </div>
        </div>
        <p className="mt-8 text-sm text-slate-500">{note}</p>
      </div>
    </section>
  );
}

function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}
