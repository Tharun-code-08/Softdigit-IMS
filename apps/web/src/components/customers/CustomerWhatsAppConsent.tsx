import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { useCustomerWhatsAppConsent, useSetCustomerWhatsAppConsent } from '@/hooks/use-document-whatsapp';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * Whether this customer gets documents on the shop's WhatsApp. Shown once the shop has a number
 * connected. A customer's own STOP or START reply changes it too.
 */
export function CustomerWhatsAppConsent({ customerId }: { customerId: string }) {
  const { data } = useCustomerWhatsAppConsent(customerId);
  const update = useSetCustomerWhatsAppConsent(customerId);
  const user = useAuthStore((s) => s.user);
  if (!data?.available) return null;
  const canEdit = hasPermission(user, 'shop:write') && Boolean(data.number);

  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm" data-testid="customer-whatsapp-consent">
      <div className="space-y-0.5">
        <label htmlFor={`wa-consent-${customerId}`} className="font-medium">
          Documents on WhatsApp
        </label>
        <p className="text-muted-foreground">
          {!data.number
            ? 'Add a mobile number to send invoices and receipts on WhatsApp.'
            : data.state === 'OPTED_OUT'
              ? 'Turned off. The customer gets no WhatsApp messages from you.'
              : `Invoices and receipts go to ${data.number}.`}
        </p>
      </div>
      <Switch
        id={`wa-consent-${customerId}`}
        checked={Boolean(data.number) && data.allowed}
        disabled={!canEdit || update.isPending}
        onCheckedChange={(on) =>
          update.mutate(on, {
            onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save')),
          })
        }
        aria-label="Documents on WhatsApp"
      />
    </div>
  );
}
