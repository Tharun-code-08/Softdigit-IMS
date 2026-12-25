import { useState } from 'react';
import { useConfirm } from '@/hooks/use-confirm';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { CheckCircle2, Copy, Mail, Pencil, Plus, Trash2, XCircle } from '@/components/ui/icons';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useCreateEmailSender,
  useDeleteEmailSender,
  useEmailSenders,
  useFetchDomainDkim,
  useSendSenderVerification,
  useTestSenderSmtp,
  useUpdateEmailSender,
  useValidateEmailDomain,
  useVerifySenderOtp,
  type EmailSenderRow,
  type ConfigureSenderSmtpPayload,
} from '@/hooks/use-email-senders';
import { getApiErrorMessage } from '@/lib/api-error';

function statusBadge(status: EmailSenderRow['status']) {
  if (status === 'VERIFIED') return <Badge variant="success">Verified</Badge>;
  if (status === 'FAILED') return <Badge variant="destructive">Failed</Badge>;
  return <Badge variant="secondary">Pending</Badge>;
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  } catch {
    toast.error(`Could not copy ${label.toLowerCase()}`);
  }
}

export function SenderEmailPreferencesPanel() {
  const { data, isLoading, isError, error, refetch } = useEmailSenders();
  const { confirm, confirmDialog } = useConfirm();
  const createSender = useCreateEmailSender();
  const updateSender = useUpdateEmailSender();
  const deleteSender = useDeleteEmailSender();
  const validateDomain = useValidateEmailDomain();
  const fetchDkim = useFetchDomainDkim();
  const sendVerification = useSendSenderVerification();
  const verifyOtp = useVerifySenderOtp();
  const testSmtp = useTestSenderSmtp();

  const [newSenderOpen, setNewSenderOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');

  const [dnsOpen, setDnsOpen] = useState(false);
  const [dnsDomain, setDnsDomain] = useState('');
  const [dnsHost, setDnsHost] = useState('');
  const [dnsValue, setDnsValue] = useState('');

  const [otpOpen, setOtpOpen] = useState(false);
  const [otpSender, setOtpSender] = useState<EmailSenderRow | null>(null);
  const [otpCode, setOtpCode] = useState('');

  const [editOpen, setEditOpen] = useState(false);
  const [editSender, setEditSender] = useState<EmailSenderRow | null>(null);
  const [editName, setEditName] = useState('');

  const [smtpOpen, setSmtpOpen] = useState(false);
  const [smtpSender, setSmtpSender] = useState<EmailSenderRow | null>(null);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');

  if (isError) {
    return <FormErrorBanner message={getApiErrorMessage(error, 'Could not load your email senders.')} onRetry={() => void refetch()} />;
  }
  if (isLoading || !data) {
    return <LoadingSkeleton rows={3} cols={3} />;
  }

  const primaryPublicGmail = [...data.publicSenders, ...data.customDomains.flatMap((d) => d.senders)].find(
    (sender) => sender.isPrimary && sender.isPublicDomain && sender.email.endsWith('@gmail.com'),
  );

  const openSmtpModal = (sender: EmailSenderRow) => {
    setSmtpSender(sender);
    setSmtpUser(sender.email);
    setSmtpHost(sender.email.includes('@gmail.') ? 'smtp.gmail.com' : 'smtp.zoho.com');
    setSmtpPort('587');
    setSmtpPassword('');
    setSmtpOpen(true);
  };

  const smtpPayload = (): ConfigureSenderSmtpPayload => ({
    host: smtpHost.trim(),
    port: Number(smtpPort),
    // Port 465 is TLS from the first byte. The other mail ports change to TLS before the sign-in.
    secure: Number(smtpPort) === 465,
    user: smtpUser.trim(),
    password: smtpPassword,
  });

  const submitSmtpTest = async () => {
    if (!smtpSender) return;
    try {
      await testSmtp.mutateAsync({ senderId: smtpSender.id, ...smtpPayload() });
      toast.success('SMTP test email sent and settings saved');
      setSmtpOpen(false);
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'SMTP test failed'));
    }
  };

  const renderSmtpAction = (sender: EmailSenderRow) => {
    if (sender.status !== 'VERIFIED') return null;
    // Verified through the mail provider: it sends through SoftdigitIMS and has no mail server to configure.
    if (sender.sendsThroughSoftdigit) return <Badge variant="secondary">Sends via SoftdigitIMS</Badge>;
    return (
      <Button size="sm" variant={sender.smtpRequired ? 'default' : 'outline'} onClick={() => openSmtpModal(sender)}>
        {sender.smtpConfigured ? 'Update SMTP' : 'Configure SMTP'}
      </Button>
    );
  };

  const openDnsModal = async (domain: string) => {
    try {
      const record = await fetchDkim.mutateAsync(domain);
      setDnsDomain(domain);
      setDnsHost(record.dkimHost);
      setDnsValue(record.dkimValue);
      setDnsOpen(true);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to load DNS record'));
    }
  };

  const submitNewSender = async () => {
    try {
      await createSender.mutateAsync({ displayName: displayName.trim(), email: email.trim() });
      toast.success('Sender added');
      setNewSenderOpen(false);
      setDisplayName('');
      setEmail('');
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to add sender'));
    }
  };

  const submitEdit = async () => {
    if (!editSender) return;
    try {
      await updateSender.mutateAsync({ id: editSender.id, displayName: editName.trim() });
      toast.success('Sender updated');
      setEditOpen(false);
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to update sender'));
    }
  };

  const makePrimary = async (sender: EmailSenderRow) => {
    try {
      await updateSender.mutateAsync({ id: sender.id, isPrimary: true });
      toast.success('Primary sender updated');
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to set primary sender'));
    }
  };

  const removeSender = async (sender: EmailSenderRow) => {
    const ok = await confirm({
      title: `Remove the sender ${sender.email}?`,
      description: sender.isPrimary
        ? 'This is your primary sender. Emails go out from the default address until you choose another primary sender.'
        : 'Emails stop going out from this address.',
      confirmLabel: 'Remove sender',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await deleteSender.mutateAsync(sender.id);
      toast.success('Sender removed');
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to remove sender'));
    }
  };

  const validateDns = async () => {
    try {
      await validateDomain.mutateAsync(dnsDomain);
      toast.success('Domain authenticated');
      setDnsOpen(false);
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Domain validation failed'));
    }
  };

  const resendVerification = async (sender: EmailSenderRow) => {
    try {
      await sendVerification.mutateAsync(sender.id);
      toast.success(`Verification email sent from ${data.platform.from}`);
      setOtpSender(sender);
      setOtpCode('');
      setOtpOpen(true);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to send verification email'));
    }
  };

  const submitOtp = async () => {
    if (!otpSender) return;
    try {
      await verifyOtp.mutateAsync({ senderId: otpSender.id, otpCode: otpCode.trim() });
      toast.success('Sender verified — configure SMTP next');
      setOtpOpen(false);
      const verified = { ...otpSender, status: 'VERIFIED' as const };
      openSmtpModal(verified);
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Verification failed'));
    }
  };

  return (
    <div className="space-y-3">
      {confirmDialog}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Sender Email Preferences</CardTitle>
            <CardDescription>
              Platform emails use {data.platform.from}. Business emails send from your verified primary sender mailbox.
            </CardDescription>
          </div>
          <Button size="sm" onClick={() => setNewSenderOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Sender
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="rounded-lg border bg-muted/30 px-4 py-2.5 text-sm">
            <p className="font-medium">Platform mailbox (read-only)</p>
            <p className="mt-1 text-muted-foreground">{data.platform.guidance}</p>
            <div className="mt-2 grid gap-2 md:grid-cols-3">
              <div>
                <p className="text-xs uppercase text-muted-foreground">From</p>
                <p>{data.platform.from}</p>
              </div>
              <div>
                <p className="text-xs uppercase text-muted-foreground">Reply-to</p>
                <p>{data.platform.replyTo}</p>
              </div>
              <div>
                <p className="text-xs uppercase text-muted-foreground">SMTP</p>
                <p>{data.platform.configured ? 'Configured' : 'Not configured'}</p>
              </div>
            </div>
          </div>

          {primaryPublicGmail ? (
            <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 text-sm text-amber-950 dark:text-amber-300">
              <p className="font-medium">Gmail daily sending limit</p>
              <p className="mt-1">
                Your primary sender uses Gmail. Free Gmail accounts are limited to about 500 emails per day. Enable Google
                2-Step Verification before creating an App Password for SMTP.
              </p>
            </div>
          ) : null}

          <div className="space-y-3">
            {data.customDomains.length === 0 ? (
              <p className="text-sm text-muted-foreground">No custom-domain senders yet.</p>
            ) : (
              data.customDomains.map((domain) => (
                <div key={domain.id} className="rounded-lg border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {domain.status === 'VERIFIED' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <XCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      )}
                      <span className="font-medium">{domain.domain}</span>
                      {statusBadge(domain.status)}
                    </div>
                    {domain.method === 'ses_dkim' ? (
                      <span className="text-xs text-muted-foreground">Managed under Send from your own domain</span>
                    ) : domain.status !== 'VERIFIED' ? (
                      <Button size="sm" variant="link" onClick={() => openDnsModal(domain.domain)}>
                        Authenticate Now
                      </Button>
                    ) : null}
                  </div>
                  <div className="mt-3 space-y-2">
                    {domain.senders.map((sender) => (
                      <div
                        key={sender.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Mail className="h-4 w-4 text-muted-foreground" />
                          <span>{sender.displayName}</span>
                          {sender.isPrimary ? <Badge>Primary</Badge> : null}
                          <span className="text-muted-foreground">{sender.email}</span>
                          {statusBadge(sender.status)}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {renderSmtpAction(sender)}
                          {!sender.isPrimary && !sender.sendsThroughSoftdigit ? (
                            <Button size="sm" variant="ghost" onClick={() => makePrimary(sender)}>
                              Set primary
                            </Button>
                          ) : null}
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Edit sender ${sender.email}`}
                            onClick={() => {
                              setEditSender(sender);
                              setEditName(sender.displayName);
                              setEditOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button size="icon" variant="ghost" aria-label={`Remove sender ${sender.email}`} onClick={() => removeSender(sender)}>
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-3">
            <p className="text-sm font-semibold">Public domains</p>
            <div className="rounded-lg border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
              Public emails (Gmail, Outlook, etc.) are verified by OTP from {data.platform.from}. After verification,
              configure SMTP (Gmail App Password requires 2-Step Verification) so business emails send from your address.
            </div>
            {data.publicSenders.length === 0 ? (
              <p className="text-sm text-muted-foreground">No public-domain senders yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="min-w-full text-sm">
                  <thead className="bg-muted/40 text-left">
                    <tr>
                      <th className="px-4 py-2 font-medium">Name</th>
                      <th className="px-4 py-2 font-medium">Email</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.publicSenders.map((sender) => (
                      <tr key={sender.id} className="border-t">
                        <td className="px-4 py-3">
                          {sender.displayName}
                          {sender.isPrimary ? <Badge className="ml-2">PRIMARY</Badge> : null}
                        </td>
                        <td className="px-4 py-3">{sender.email}</td>
                        <td className="px-4 py-3">
                          {sender.status === 'VERIFIED' ? (
                            statusBadge(sender.status)
                          ) : (
                            <button
                              type="button"
                              className="text-amber-700 dark:text-amber-300 underline-offset-2 hover:underline"
                              onClick={() => resendVerification(sender)}
                            >
                              Unverified (Resend Email)
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            {renderSmtpAction(sender)}
                            {!sender.isPrimary ? (
                              <Button size="sm" variant="ghost" onClick={() => makePrimary(sender)}>
                                Set primary
                              </Button>
                            ) : null}
                            <Button size="icon" variant="ghost" aria-label={`Remove sender ${sender.email}`} onClick={() => removeSender(sender)}>
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog open={newSenderOpen} onOpenChange={setNewSenderOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Sender</DialogTitle>
            <DialogDescription>Add a custom-domain or public-domain sender for {data.companyName}.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="sender-name">Display name</Label>
              <Input id="sender-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sender-email">Email address</Label>
              <Input id="sender-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewSenderOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitNewSender} disabled={createSender.isPending}>
              Add sender
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit sender</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="edit-sender-name">Display name</Label>
            <Input id="edit-sender-name" value={editName} onChange={(e) => setEditName(e.target.value)} />
          </div>
          <DialogFooter>
            <Button onClick={submitEdit} disabled={updateSender.isPending}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dnsOpen} onOpenChange={setDnsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Authenticate {dnsDomain}</DialogTitle>
            <DialogDescription>
              Add the TXT record below at your DNS provider, then click Validate. Also add this domain in Zoho Mail if
              you want the From header to use your domain address.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Host name</Label>
              <div className="flex gap-2">
                <Input value={dnsHost} readOnly />
                <Button type="button" variant="outline" size="icon" aria-label="Copy host name" onClick={() => copyText(dnsHost, 'Host name')}>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Value</Label>
              <div className="flex gap-2">
                <Input value={dnsValue} readOnly />
                <Button type="button" variant="outline" size="icon" aria-label="Copy record value" onClick={() => copyText(dnsValue, 'Value')}>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDnsOpen(false)}>
              Cancel
            </Button>
            <Button onClick={validateDns} disabled={validateDomain.isPending}>
              Validate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={otpOpen} onOpenChange={setOtpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify {otpSender?.email}</DialogTitle>
            <DialogDescription>
              Enter the 6-digit code sent from {data.platform.from}. Then configure SMTP to send business emails.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            maxLength={6}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => otpSender && resendVerification(otpSender)}>
              Resend email
            </Button>
            <Button onClick={submitOtp} disabled={verifyOtp.isPending || otpCode.length !== 6}>
              Verify
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={smtpOpen} onOpenChange={setSmtpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Configure SMTP — {smtpSender?.email}</DialogTitle>
            <DialogDescription>
              For Gmail, enable 2-Step Verification, create an App Password, and use smtp.gmail.com:587. A test email is
              sent to your mailbox when you save.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1 md:col-span-2">
              <Label>SMTP host</Label>
              <Input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.gmail.com" />
            </div>
            <div className="space-y-1">
              <Label>Port</Label>
              <Input value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="587" />
            </div>
            <div className="space-y-1">
              <Label>Username</Label>
              <Input value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>App password</Label>
              <Input
                type="password"
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                placeholder="Gmail App Password"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSmtpOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitSmtpTest} disabled={testSmtp.isPending || !smtpPassword.trim()}>
              Test &amp; save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
