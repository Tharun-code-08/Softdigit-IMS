import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { LeadSource } from '@/lib/talk-to-us';
import { TalkToUsForm } from './TalkToUsForm';

export type TalkToUsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: LeadSource;
  title?: string;
  description?: string;
};

/** The "Talk to us" form in a dialog. Leaving the dialog clears the form, so it opens blank next time. */
export function TalkToUsDialog({
  open,
  onOpenChange,
  source,
  title = 'Talk to us',
  description = 'Tell us about your business and our team will call you.',
}: TalkToUsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <TalkToUsForm source={source} idPrefix="lead-dialog" onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

export default TalkToUsDialog;
