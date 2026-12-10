import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useBillingContact, useSetBillingContact } from '@/hooks/use-billing-contact';
import type { EmailSenderPrefs } from '@/hooks/use-email-notifications';
import { getApiErrorMessage } from '@/lib/api-error';

const MAX_SIGNATURE = 1000;

/**
 * How the workspace's business email looks to the people who get it: the name and reply address used when
 * documents go from the SoftdigitIMS address, and a signature at the end of every email. Saved with the
 * rest of the email settings.
 */
export function EmailLookCard({ value, onChange }: { value: EmailSenderPrefs; onChange: (next: EmailSenderPrefs) => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>How your email looks</CardTitle>
        <CardDescription>
          Used when documents go out from the SoftdigitIMS address, and for the signature on every business email. Save with the button above.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="sender-display-name">Name shown before &ldquo;via SoftdigitIMS&rdquo;</Label>
          <Input
            id="sender-display-name"
            value={value.displayName}
            maxLength={80}
            placeholder="Your business name"
            onChange={(event) => onChange({ ...value, displayName: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sender-reply-to">Reply-To address</Label>
          <Input
            id="sender-reply-to"
            type="email"
            value={value.replyTo}
            placeholder="Default: your shop's email"
            onChange={(event) => onChange({ ...value, replyTo: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">Where customers&rsquo; replies go when an email is sent from the SoftdigitIMS address.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sender-signature">Signature</Label>
          <Textarea
            id="sender-signature"
            rows={4}
            value={value.signature}
            maxLength={MAX_SIGNATURE}
            placeholder={'Thank you,\nAccounts team · +91 98765 43210'}
            onChange={(event) => onChange({ ...value, signature: event.target.value })}
          />
          <p className="text-right text-xs text-muted-foreground">{value.signature.length}/{MAX_SIGNATURE}</p>
        </div>
      </CardContent>
    </Card>
  );
}

/** The billing contact: a second address that gets invoices and billing notices. Saved on its own. */
export function BillingContactCard() {
  const { data } = useBillingContact();
  const save = useSetBillingContact();
  const [email, setEmail] = useState('');
  useEffect(() => {
    if (data) setEmail(data.email ?? '');
  }, [data]);
  const changed = (data?.email ?? '') !== email.trim().toLowerCase();

  const onSave = async () => {
    try {
      await save.mutateAsync(email.trim() ? email.trim() : null);
      toast.success(email.trim() ? 'Billing contact saved' : 'Billing contact removed');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save the billing contact'));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing contact</CardTitle>
        <CardDescription>
          Besides your owners and admins, invoices, payment reminders and billing notices from SoftdigitIMS are copied here: an accounts desk, for example.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor="billing-contact">Billing email</Label>
          <Input id="billing-contact" type="email" value={email} placeholder="accounts@yourbusiness.com" onChange={(event) => setEmail(event.target.value)} />
        </div>
        <Button onClick={() => void onSave()} disabled={!changed} loading={save.isPending} loadingLabel="Saving…">
          Save contact
        </Button>
      </CardContent>
    </Card>
  );
}
