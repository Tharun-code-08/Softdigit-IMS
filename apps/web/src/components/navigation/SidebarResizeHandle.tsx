import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_KEY_STEP,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_SNAP_TO_MINI,
  clampSidebarWidth,
} from '@/lib/sidebar-size';

type Props = {
  mini: boolean;
  width: number;
  onCollapsedChange: (collapsed: boolean) => void;
  /** `done` is true when the drag or key press ends, so the width can be saved. */
  onWidthChange: (width: number, done: boolean) => void;
};

const BODY_CLASS = 'sidebar-resizing';

/**
 * The sidebar's right edge. Drag it to set the width (200 to 360px); drag it far left to fold
 * the sidebar to mini, and back out to open it. Double-click resets the width. With the
 * keyboard it is a separator: arrows resize, Home and End jump to the limits.
 */
export function SidebarResizeHandle({ mini, width, onCollapsedChange, onWidthChange }: Props) {
  const [dragging, setDragging] = useState(false);
  const live = useRef({ mini, width });
  live.current = { mini, width };
  // The width when the drag began: a drag that ends folded keeps it for the next opening.
  const startWidth = useRef(width);

  useEffect(() => () => document.body.classList.remove(BODY_CLASS), []);

  function follow(x: number) {
    if (x < SIDEBAR_SNAP_TO_MINI) {
      if (!live.current.mini) onCollapsedChange(true);
      return;
    }
    if (live.current.mini) onCollapsedChange(false);
    const next = clampSidebarWidth(x);
    if (next !== live.current.width) onWidthChange(next, false);
  }

  function stop(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
    document.body.classList.remove(BODY_CLASS);
    onWidthChange(live.current.mini ? startWidth.current : live.current.width, true);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = mini ? width : width + SIDEBAR_KEY_STEP;
    else if (event.key === 'ArrowLeft') {
      if (mini) return;
      if (width <= SIDEBAR_MIN_WIDTH) { event.preventDefault(); onCollapsedChange(true); return; }
      next = width - SIDEBAR_KEY_STEP;
    } else if (event.key === 'Home') next = SIDEBAR_MIN_WIDTH;
    else if (event.key === 'End') next = SIDEBAR_MAX_WIDTH;
    if (next === null) return;
    event.preventDefault();
    if (mini) onCollapsedChange(false);
    onWidthChange(clampSidebarWidth(next), true);
  }

  return <div
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize sidebar"
    aria-valuemin={SIDEBAR_MIN_WIDTH}
    aria-valuemax={SIDEBAR_MAX_WIDTH}
    aria-valuenow={mini ? SIDEBAR_MIN_WIDTH : width}
    aria-valuetext={mini ? 'Collapsed' : `${width} pixels`}
    tabIndex={0}
    title="Drag to resize. Double-click to reset."
    data-testid="sidebar-resize-handle"
    className={cn('simple-sidebar-resize', dragging && 'is-dragging')}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      startWidth.current = width;
      setDragging(true);
      document.body.classList.add(BODY_CLASS);
    }}
    onPointerMove={(event) => { if (dragging) follow(event.clientX); }}
    onPointerUp={stop}
    onPointerCancel={stop}
    onDoubleClick={() => { if (mini) onCollapsedChange(false); onWidthChange(SIDEBAR_DEFAULT_WIDTH, true); }}
    onKeyDown={onKeyDown}
  />;
}
