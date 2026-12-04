import { useId } from 'react';
import { cn } from '@/lib/cn';

/**
 * The assistant's mark: a speech bubble with a rising three-bar chart cut out of it,
 * for "ask about your business numbers". It is drawn in currentColor and the bars are
 * cut out (a mask), so whatever is behind shows through: white on the indigo launcher,
 * indigo on a card, and right in the dark theme too.
 */
export function AssistantMark({ size = 20, className, title }: { size?: number; className?: string; title?: string }) {
  const id = useId();
  const mask = `assistant-mark-${id.replace(/:/g, '')}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={cn('shrink-0', className)}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="#fff" />
          <rect x="6.6" y="11.2" width="2.5" height="3.6" rx="1.25" fill="#000" />
          <rect x="10.75" y="8.7" width="2.5" height="6.1" rx="1.25" fill="#000" />
          <rect x="14.9" y="6.2" width="2.5" height="8.6" rx="1.25" fill="#000" />
        </mask>
      </defs>
      <path
        mask={`url(#${mask})`}
        fill="currentColor"
        d="M7 2.5h10a5 5 0 0 1 5 5v5.5a5 5 0 0 1-5 5h-5.6l-4.3 3.3c-.66.5-1.6-.06-1.47-.88L6 18A5 5 0 0 1 2 13V7.5a5 5 0 0 1 5-5z"
      />
    </svg>
  );
}

/** The mark in a round tile, as the assistant's avatar beside its replies. */
export function AssistantAvatar({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn('flex shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/15 dark:bg-primary/20', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <AssistantMark size={Math.round(size * 0.6)} />
    </span>
  );
}
