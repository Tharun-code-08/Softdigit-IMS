import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { spacing } from '@/theme';

type Spot = RefObject<ViewInstance | null>;
type Spots = Set<Spot>;

const SpotsContext = createContext<Spots | null>(null);
/** Around the fields of one ScrollView: those that are marked tell it where they stand. */
export const MarkedSpots = SpotsContext.Provider;

/** For the outer view of a field, which also needs `collapsable={false}`: a marked field can then be scrolled to. */
export function useMarkedSpot(isMarked: boolean): Spot {
  const spot = useRef<ViewInstance>(null);
  const spots = useContext(SpotsContext);
  useEffect(() => {
    if (!spots || !isMarked) return;
    spots.add(spot);
    return () => {
      spots.delete(spot);
    };
  }, [spots, isMarked]);
  return spot;
}

/** Until the marks are drawn and laid out, and until every field has said where it stands. */
const SETTLE_MS = 80;
const MEASURED_MS = 40;

/**
 * For a ScrollView with the fields of a form: each time `looks` counts up it goes to the marked field that stands highest.
 * `scroll` is its `ref`, `inner` its `innerViewRef`, and `spots` goes to MarkedSpots around what is in it.
 */
export function useFirstMark(looks = 0): { scroll: RefObject<ScrollViewInstance | null>; inner: RefObject<ViewInstance | null>; spots: Spots } {
  const scroll = useRef<ScrollViewInstance>(null);
  const inner = useRef<ViewInstance>(null);
  const [spots] = useState<Spots>(() => new Set());
  useEffect(() => {
    if (looks === 0) return;
    let first = Number.POSITIVE_INFINITY;
    const measure = () => {
      const within = inner.current;
      if (!within) return;
      for (const spot of spots) spot.current?.measureLayout(within, (_left, top) => { first = Math.min(first, top); });
    };
    const go = () => {
      if (Number.isFinite(first)) scroll.current?.scrollTo({ y: Math.max(0, first - spacing.base), animated: true });
    };
    const timers = [setTimeout(measure, SETTLE_MS), setTimeout(go, SETTLE_MS + MEASURED_MS)];
    return () => timers.forEach(clearTimeout);
  }, [looks, spots]);
  return { scroll, inner, spots };
}
