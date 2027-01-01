import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import type { LeadForm, LeadForms } from '../types';
import { useCodeImage, useFormSecret } from './hooks';

/** Where the server is reached from outside: what it was told, else where this app asks. */
export const outsideAddress = (base: string | null, path: string) => `${base ?? new URL(api.defaults.baseURL ?? '/', window.location.origin).origin}${path}`;

/** Lines for a website: the form in a frame, with the campaign of the page's own address passed on. */
export const embedCode = (link: string) =>
  `<iframe id="sd-lead-form" src="${link}" title="Enquiry form" style="width:100%;height:720px;border:0"></iframe>\n<script>var c=new URLSearchParams(location.search).get('utm_campaign');if(c)document.getElementById('sd-lead-form').src='${link}?c='+encodeURIComponent(c)</script>`;

export function Copy({ label, value }: { label: string; value: string }) {
  const copy = () => void navigator.clipboard.writeText(value).then(() => toast.success('Copied'), () => toast.error('Could not copy. Select the text and copy it.'));
  return (
    <div>
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <div className="flex gap-2">
        <Input aria-label={label} readOnly value={value} onFocus={(event) => event.target.select()} />
        <Button type="button" size="sm" variant="outline" aria-label={`Copy: ${label}`} onClick={copy}>Copy</Button>
      </div>
    </div>
  );
}

function Code({ link, name }: { link: string; name: string }) {
  const code = useCodeImage();
  if (!code.data) {
    return <Button type="button" size="sm" variant="outline" loading={code.isPending} aria-label={`QR code: ${name}`} onClick={() => code.mutate(link, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not make the QR code')) })}>QR code</Button>;
  }
  return (
    <div>
      <img src={code.data.image} alt={`QR code: ${name}`} width={160} height={160} />
      <a className="text-sm text-primary hover:underline" href={code.data.image} download={`${name}.png`}>Save the picture</a>
    </div>
  );
}

/** A secret address for a machine. Only its fingerprint is kept, so it is shown once. */
function Secret({ form, base, kind }: { form: LeadForm; base: string | null; kind: 'hook' | 'google' }) {
  const make = useFormSecret();
  const { confirm, confirmDialog } = useConfirm();
  const [made, setMade] = useState<{ secret: string; path: string } | null>(null);
  const exists = kind === 'hook' ? form.hookSet : form.googleSet;
  const what = kind === 'hook' ? 'secret address' : 'Google key';
  const ask = async () => {
    if (exists && !(await confirm({ title: `Make a new ${what}?`, description: 'The old one stops working at once.', confirmLabel: 'Make a new one', variant: 'destructive' }))) return;
    make.mutate({ id: form.id, kind }, { onSuccess: setMade, onError: (error) => toast.error(getApiErrorMessage(error, `Could not make the ${what}`)) });
  };
  return (
    <div className="space-y-2">
      <p className="font-medium">{kind === 'hook' ? 'Leads from another system' : 'Google Ads lead form'}</p>
      {made ? (
        <>
          <Copy label={kind === 'hook' ? 'Address to send to (POST)' : 'Webhook URL'} value={outsideAddress(base, made.path)} />
          {kind === 'google' ? <Copy label="Key" value={made.secret} /> : null}
          <p className="text-xs text-muted-foreground">Copy it now. It is not shown again.</p>
        </>
      ) : null}
      <Button type="button" size="sm" variant="outline" loading={make.isPending} onClick={() => void ask()}>{exists ? `Make a new ${what}` : `Make the ${what}`}</Button>
      {confirmDialog}
    </div>
  );
}

export function Share({ form, data }: { form: LeadForm; data: LeadForms }) {
  const link = outsideAddress(data.base, form.path);
  return (
    <div className="mt-3 space-y-3">
      {data.doors.forms ? (
        <>
          <Copy label="Link to the form" value={link} />
          <Copy label="To put it on your website" value={embedCode(link)} />
          <Code link={link} name={form.name} />
          {form.whatsappLink ? (
            <>
              <Copy label="Chat on WhatsApp link (keeps the campaign)" value={form.whatsappLink} />
              <Code link={form.whatsappLink} name={`${form.name} WhatsApp`} />
            </>
          ) : null}
        </>
      ) : null}
      {data.doors.hooks ? <Secret form={form} base={data.base} kind="hook" /> : null}
      {data.doors.googleLeads ? <Secret form={form} base={data.base} kind="google" /> : null}
    </div>
  );
}
