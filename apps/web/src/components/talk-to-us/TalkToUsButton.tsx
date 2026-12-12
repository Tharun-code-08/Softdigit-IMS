import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { trackEvent } from '@/lib/analytics';
import type { LeadSource } from '@/lib/talk-to-us';

// The form, its validation and the dialog are fetched when someone first asks to talk, not with the page.
const TalkToUsDialog = lazy(() => import('./TalkToUsDialog'));

type TalkToUsButtonProps = {
  /** What the API stores with the request: one of the sources it accepts. */
  source: LeadSource;
  /** Where on the site the button is, for the analytics events (talk_to_us_open and talk_to_us_submit); `source` when left out. */
  analyticsSource?: string;
  /** The button text; "Talk to us" when left out. */
  children?: ReactNode;
  title?: string;
  description?: string;
  className?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  /** A plain element in place of the design-system button, for pages with their own button look. */
  unstyled?: boolean;
};

/** A button and its dialog in one line: `<TalkToUsButton source="demo_button">Book a demo</TalkToUsButton>`. */
export function TalkToUsButton({ source, analyticsSource, children = 'Talk to us', title, description, className, variant, size, unstyled }: TalkToUsButtonProps) {
  const [open, setOpen] = useState(false);
  // Mounted at the first click and kept, so closing it does not lose the code already fetched.
  const [wanted, setWanted] = useState(false);
  const onClick = () => {
    trackEvent('talk_to_us_open', { source: analyticsSource ?? source });
    setWanted(true);
    setOpen(true);
  };
  return (
    <>
      {unstyled ? (
        <button type="button" className={className} onClick={onClick} aria-haspopup="dialog">{children}</button>
      ) : (
        <Button type="button" variant={variant} size={size} className={className} onClick={onClick} aria-haspopup="dialog">{children}</Button>
      )}
      {wanted ? (
        <Suspense fallback={null}>
          <TalkToUsDialog open={open} onOpenChange={setOpen} source={source} analyticsSource={analyticsSource} title={title} description={description} />
        </Suspense>
      ) : null}
    </>
  );
}

export default TalkToUsButton;
