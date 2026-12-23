import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { labelTables } from '@/lib/mobile-table';

const PHONE = '(max-width: 767px)';

const shownTab = new WeakMap<Element, Element>();
/** A long tab row opens at the active tab, not at its start. Only the row scrolls, never the page. */
function showActiveTabs() {
  document.querySelectorAll('main [role="tablist"]').forEach((list) => {
    const active = list.querySelector('[role="tab"][aria-selected="true"]');
    if (!active || shownTab.get(list) === active || list.scrollWidth <= list.clientWidth) return;
    shownTab.set(list, active);
    const row = list.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < row.left || tab.right > row.right) list.scrollLeft += tab.left - row.left - (row.width - tab.width) / 2;
  });
}

/**
 * Phones only: turns on the phone layout (mobile.css), labels tables so they show as cards, and tucks
 * the floating buttons away while the page scrolls down. The POS screen keeps its own layout.
 */
export function MobileExperience() {
  const { pathname } = useLocation();
  const enabled = pathname !== '/pos';

  useEffect(() => {
    if (!enabled || typeof window.matchMedia !== 'function') return;
    const phone = window.matchMedia(PHONE);
    let stop: (() => void) | undefined;

    const start = () => {
      const { body } = document;
      body.classList.add('m-redesign');
      let frame = 0;
      const label = () => { frame = 0; labelTables(document); showActiveTabs(); };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(label); };
      // Attributes are not watched, so labelling never triggers itself.
      const observer = new MutationObserver(schedule);
      observer.observe(body, { childList: true, subtree: true, characterData: true });
      labelTables(document);

      let last = window.scrollY;
      const onScroll = () => {
        const y = window.scrollY;
        if (Math.abs(y - last) < 8) return;
        body.classList.toggle('m-scrolling-down', y > last && y > 80);
        last = y;
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        observer.disconnect();
        if (frame) cancelAnimationFrame(frame);
        window.removeEventListener('scroll', onScroll);
        body.classList.remove('m-redesign', 'm-scrolling-down');
      };
    };
    const sync = () => { stop?.(); stop = phone.matches ? start() : undefined; };
    sync();
    phone.addEventListener?.('change', sync);
    return () => { phone.removeEventListener?.('change', sync); stop?.(); };
  }, [enabled]);

  useEffect(() => { document.body.classList.remove('m-scrolling-down'); }, [pathname]);

  return null;
}
