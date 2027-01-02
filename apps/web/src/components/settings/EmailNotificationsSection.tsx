import { useEffect, useMemo, useState } from 'react';
import { useConfirm } from '@/hooks/use-confirm';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { useSearchParams } from 'react-router-dom';
import { Eye, Mail, Save } from '@/components/ui/icons';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SettingsSectionHeader } from '@/components/settings/SettingsSectionHeader';
import { useShops } from '@/hooks/use-shops';
import {
  useEmailNotifications,
  usePreviewEmailTemplate,
  useUpdateEmailNotifications,
  type EmailNotificationsConfig,
  type EmailTemplateDefinition,
} from '@/hooks/use-email-notifications';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { BillingContactCard, EmailLookCard } from '@/components/settings/EmailLookCard';
import { SenderEmailPreferencesPanel } from '@/components/settings/SenderEmailPreferencesPanel';
import { OwnDomainCard } from '@/components/settings/OwnDomainCard';
import { WorkspaceMailCard } from '@/components/settings/WorkspaceMailCard';

const COMPANY_SCOPE = '__company__';

type SidebarView =
  | { kind: 'sender' }
  | { kind: 'reminders' }
  | { kind: 'template'; id: string }
  | { kind: 'internal'; key: keyof EmailNotificationsConfig['internalAlerts'] };

const GROUP_ORDER = ['procurement', 'sales', 'warehouse', 'system'] as const;
const GROUP_LABELS: Record<(typeof GROUP_ORDER)[number], string> = {
  procurement: 'Procurement',
  sales: 'Sales',
  warehouse: 'Warehouse',
  system: 'System',
};

const INTERNAL_ALERT_META: Record<
  keyof EmailNotificationsConfig['internalAlerts'],
  { label: string; description: string; defaultRecipients: string }
> = {
  lowStock: {
    label: 'Low Stock',
    description: 'Email inventory managers when stock falls below minimum level, once a day at most for each shop.',
    defaultRecipients: 'role:inventory',
  },
  rfqDeadline: {
    label: 'RFQ Deadline',
    description: 'Email procurement when an RFQ response deadline is within 24 hours.',
    defaultRecipients: 'role:procurement',
  },
  invoiceOverdue: {
    label: 'Invoice Overdue',
    description: 'Email accounts when a customer invoice is past due with open balance, once a day at most for each shop.',
    defaultRecipients: 'role:accounts',
  },
  goodsReceiptPosted: {
    label: 'Goods Receipt Posted',
    description: 'Email inventory when a goods receipt is posted.',
    defaultRecipients: 'role:inventory',
  },
};

function parseEmailList(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function formatEmailList(values?: string[]): string {
  return (values ?? []).join(', ');
}

function parseDays(value: string, min = 0): number[] {
  return [...new Set(value.split(',').map((part) => Number(part.trim())).filter((n) => Number.isInteger(n) && n >= min && n <= 365))];
}

function formatDays(values?: number[]): string {
  return (values ?? []).join(', ');
}

function resolveView(searchParams: URLSearchParams, definitions: EmailTemplateDefinition[]): SidebarView {
  const template = searchParams.get('template');
  if (template && definitions.some((def) => def.id === template)) {
    return { kind: 'template', id: template };
  }
  const alert = searchParams.get('alert');
  if (alert && alert in INTERNAL_ALERT_META) {
    return { kind: 'internal', key: alert as keyof EmailNotificationsConfig['internalAlerts'] };
  }
  const panel = searchParams.get('panel');
  if (panel === 'reminders') return { kind: 'reminders' };
  return { kind: 'sender' };
}

export function EmailNotificationsSection() {
  const { data: shops = [] } = useShops();
  const [searchParams, setSearchParams] = useSearchParams();
  const scopeShopId = searchParams.get('shopId') || COMPANY_SCOPE;
  const selectedShopId = scopeShopId === COMPANY_SCOPE ? undefined : scopeShopId;

  const { data, isLoading, isError, error, refetch } = useEmailNotifications(selectedShopId);
  const { confirm, confirmDialog } = useConfirm();
  const updateConfig = useUpdateEmailNotifications(selectedShopId);
  const previewTemplate = usePreviewEmailTemplate();

  const [draft, setDraft] = useState<EmailNotificationsConfig | null>(null);
  const [preview, setPreview] = useState<{ subject: string; text: string; html: string } | null>(null);

  const definitions = useMemo(() => data?.definitions ?? [], [data?.definitions]);
  const sender = data?.sender;
  const view = useMemo(() => resolveView(searchParams, definitions), [definitions, searchParams]);

  useEffect(() => {
    if (data?.config) {
      setDraft(JSON.parse(JSON.stringify(data.config)) as EmailNotificationsConfig);
      setPreview(null);
    }
  }, [data?.config]);

  const groupedTemplates = useMemo(() => {
    const groups = new Map<string, EmailTemplateDefinition[]>();
    for (const def of definitions) {
      if (def.group === 'internal' || def.group === 'preferences') continue;
      const bucket = groups.get(def.group) ?? [];
      bucket.push(def);
      groups.set(def.group, bucket);
    }
    return groups;
  }, [definitions]);

  const setView = (nextView: SidebarView) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', 'customization');
    next.set('section', 'email-notifications');
    next.delete('template');
    next.delete('alert');
    next.delete('panel');
    if (nextView.kind === 'template') next.set('template', nextView.id);
    if (nextView.kind === 'internal') next.set('alert', nextView.key);
    if (nextView.kind === 'reminders') next.set('panel', 'reminders');
    setSearchParams(next, { replace: true });
    setPreview(null);
  };

  const dirty = Boolean(draft && data?.config && JSON.stringify(draft) !== JSON.stringify(data.config));

  const onScopeChange = async (value: string) => {
    if (dirty) {
      const ok = await confirm({
        title: 'Discard unsaved changes?',
        description: 'Switching scope loads that scope’s settings and drops the changes you have not saved.',
        confirmLabel: 'Discard changes',
        variant: 'destructive',
      });
      if (!ok) return;
    }
    const next = new URLSearchParams(searchParams);
    next.set('tab', 'customization');
    next.set('section', 'email-notifications');
    if (value === COMPANY_SCOPE) next.delete('shopId');
    else next.set('shopId', value);
    setSearchParams(next, { replace: true });
  };

  const save = async () => {
    if (!draft) return;
    try {
      await updateConfig.mutateAsync(draft);
      toast.success('Email notification settings saved');
      await refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to save email notification settings'));
    }
  };

  const runPreview = async (templateId: string) => {
    if (!draft) return;
    try {
      const result = await previewTemplate.mutateAsync({
        templateId,
        template: draft.templates[templateId],
      });
      setPreview(result);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to preview template'));
    }
  };

  const updateTemplate = (templateId: string, patch: Partial<EmailNotificationsConfig['templates'][string]>) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        templates: {
          ...current.templates,
          [templateId]: {
            ...current.templates[templateId],
            ...patch,
          },
        },
      };
    });
  };

  const updateInternalAlert = (
    key: keyof EmailNotificationsConfig['internalAlerts'],
    patch: Partial<EmailNotificationsConfig['internalAlerts'][typeof key]>,
  ) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        internalAlerts: {
          ...current.internalAlerts,
          [key]: {
            ...current.internalAlerts[key],
            ...patch,
          },
        },
      };
    });
  };

  const selectedDefinition =
    view.kind === 'template' ? definitions.find((def) => def.id === view.id) : undefined;

  if (isError) {
    return <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the email notification settings.')} onRetry={() => void refetch()} />;
  }
  if (isLoading || !draft || !sender) {
    return <LoadingSkeleton rows={4} cols={3} />;
  }

  return (
    <div className="space-y-3">
      <SettingsSectionHeader
        title="Email notifications"
        description="Configure sender preferences, editable templates, payment reminders, and internal alert emails."
      >
        {confirmDialog}
        {dirty ? <span className="text-xs text-amber-700 dark:text-amber-300">Unsaved changes</span> : null}
        <Select value={scopeShopId} onValueChange={(v) => void onScopeChange(v)}>
          <SelectTrigger className="w-full max-md:w-auto max-md:min-w-0 max-md:flex-1 sm:w-[220px]" aria-label="Settings scope">
            <SelectValue placeholder="Scope" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={COMPANY_SCOPE}>Company defaults</SelectItem>
            {shops.map((shop) => (
              <SelectItem key={shop.id} value={shop.id}>
                {shop.shopName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button onClick={save} disabled={!dirty} loading={updateConfig.isPending} loadingLabel="Saving…">
          {updateConfig.isPending ? null : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
          Save
        </Button>
      </SettingsSectionHeader>

      {draft.isOverride ? (
        <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-300">
          <p className="font-medium">Location override active</p>
          <p className="mt-1 text-amber-900 dark:text-amber-300">
            You are editing email settings for one location. Unset values inherit company defaults.
          </p>
        </div>
      ) : null}

      {/* The section list sits in two columns so it fits on one screen beside the editor. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[440px_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardContent className="grid grid-cols-2 gap-x-3 gap-y-3 p-3 max-md:grid-cols-[minmax(0,1fr)] max-md:px-0" aria-label="Sections">
            <div className="space-y-3 max-md:flex max-md:items-center max-md:gap-2 max-md:overflow-x-auto max-md:px-3 max-md:[scrollbar-width:none] max-md:space-y-0">
              <div className="max-md:contents">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground max-md:mb-0 max-md:shrink-0">
                  Preferences
                </p>
                <button
                  type="button"
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-[13px] hover:bg-muted max-md:mt-0 max-md:min-h-10 max-md:w-auto max-md:shrink-0 max-md:gap-2 max-md:whitespace-nowrap max-md:rounded-full max-md:border max-md:border-border max-md:px-3.5',
                    view.kind === 'sender' && 'bg-muted font-medium max-md:border-primary max-md:text-primary',
                  )}
                  onClick={() => setView({ kind: 'sender' })}
                >
                  <Mail className="h-4 w-4" />
                  Sender Email
                </button>
                <button
                  type="button"
                  className={cn(
                    'mt-0.5 flex w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-[13px] hover:bg-muted max-md:mt-0 max-md:min-h-10 max-md:w-auto max-md:shrink-0 max-md:gap-2 max-md:whitespace-nowrap max-md:rounded-full max-md:border max-md:border-border max-md:px-3.5',
                    view.kind === 'reminders' && 'bg-muted font-medium max-md:border-primary max-md:text-primary',
                  )}
                  onClick={() => setView({ kind: 'reminders' })}
                >
                  Payment Reminders
                </button>
              </div>

              <div className="max-md:contents">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground max-md:mb-0 max-md:shrink-0">
                  Internal Alerts
                </p>
                <div className="space-y-0.5 max-md:contents">
                  {(Object.keys(INTERNAL_ALERT_META) as Array<keyof EmailNotificationsConfig['internalAlerts']>).map(
                    (key) => (
                      <button
                        key={key}
                        type="button"
                        className={cn(
                          'flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left text-[13px] hover:bg-muted max-md:mt-0 max-md:min-h-10 max-md:w-auto max-md:shrink-0 max-md:gap-2 max-md:whitespace-nowrap max-md:rounded-full max-md:border max-md:border-border max-md:px-3.5',
                          view.kind === 'internal' && view.key === key && 'bg-muted font-medium max-md:border-primary max-md:text-primary',
                        )}
                        onClick={() => setView({ kind: 'internal', key })}
                      >
                        <span>{INTERNAL_ALERT_META[key].label}</span>
                        {!draft.internalAlerts[key].emailEnabled ? (
                          <Badge variant="secondary">Off</Badge>
                        ) : null}
                      </button>
                    ),
                  )}
                </div>
              </div>
            </div>
            <div className="max-md:flex max-md:items-center max-md:gap-2 max-md:overflow-x-auto max-md:px-3 max-md:[scrollbar-width:none]">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground max-md:mb-0 max-md:shrink-0">
                Templates
              </p>
              <div className="space-y-2 max-md:contents">
                {GROUP_ORDER.map((group) => {
                  const items = groupedTemplates.get(group) ?? [];
                  if (items.length === 0) return null;
                  return (
                    <div key={group} className="space-y-0.5 max-md:contents">
                      <p className="px-2.5 text-[11px] text-muted-foreground max-md:shrink-0 max-md:px-1">{GROUP_LABELS[group]}</p>
                      {items.map((def) => (
                        <button
                          key={def.id}
                          type="button"
                          className={cn(
                            'flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left text-[13px] hover:bg-muted max-md:mt-0 max-md:min-h-10 max-md:w-auto max-md:shrink-0 max-md:gap-2 max-md:whitespace-nowrap max-md:rounded-full max-md:border max-md:border-border max-md:px-3.5',
                            view.kind === 'template' && view.id === def.id && 'bg-muted font-medium max-md:border-primary max-md:text-primary',
                          )}
                          onClick={() => setView({ kind: 'template', id: def.id })}
                        >
                          <span>{def.label}</span>
                          {!draft.templates[def.id]?.enabled ? (
                            <Badge variant="secondary">Off</Badge>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>

          </CardContent>
        </Card>

        <div className="space-y-4">
          {view.kind === 'sender' ? <WorkspaceMailCard /> : null}
          {view.kind === 'sender' ? <OwnDomainCard /> : null}
          {view.kind === 'sender' ? (
            <EmailLookCard value={draft.sender ?? { replyTo: '', displayName: '', signature: '' }} onChange={(sender) => setDraft({ ...draft, sender })} />
          ) : null}
          {view.kind === 'sender' ? <BillingContactCard /> : null}
          {view.kind === 'sender' ? <SenderEmailPreferencesPanel /> : null}

          {view.kind === 'reminders' ? (
            <Card>
              <CardHeader>
                <CardTitle>Payment Reminders</CardTitle>
                <CardDescription>
                  Automatic reminders are sent daily to customers before invoice due dates.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between rounded-lg border p-4">
                  <div>
                    <p className="font-medium">Enable payment reminders</p>
                    <p className="text-sm text-muted-foreground">Runs once per day when SMTP is configured.</p>
                  </div>
                  <Switch
                    checked={draft.reminders.paymentReminderEnabled}
                    onCheckedChange={(checked) =>
                      setDraft({ ...draft, reminders: { ...draft.reminders, paymentReminderEnabled: checked } })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="reminder-days">Days before due date</Label>
                  <Input
                    id="reminder-days"
                    value={formatDays(draft.reminders.paymentReminderDaysBefore)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        reminders: {
                          ...draft.reminders,
                          paymentReminderDaysBefore: parseDays(event.target.value),
                        },
                      })
                    }
                    placeholder="7, 3, 1"
                  />
                  <p className="text-xs text-muted-foreground">
                    Comma-separated list, e.g. 7, 3, 1 sends reminders 7, 3, and 1 days before due date.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="reminder-days-after">Days after due date</Label>
                  <Input
                    id="reminder-days-after"
                    value={formatDays(draft.reminders.paymentReminderDaysAfter)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        reminders: {
                          ...draft.reminders,
                          paymentReminderDaysAfter: parseDays(event.target.value, 1),
                        },
                      })
                    }
                    placeholder="Off. For example 3, 7, 14"
                  />
                  <p className="text-xs text-muted-foreground">
                    Off until you add days. For example 3, 7, 14 reminds a customer whose invoice is still unpaid 3, 7 and 14 days after it was due. The wording is the Overdue Payment Reminder template.
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {view.kind === 'template' && selectedDefinition ? (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>{selectedDefinition.label}</CardTitle>
                    <CardDescription>{selectedDefinition.description}</CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="template-enabled">Enabled</Label>
                    <Switch
                      id="template-enabled"
                      checked={draft.templates[selectedDefinition.id]?.enabled ?? true}
                      onCheckedChange={(checked) => updateTemplate(selectedDefinition.id, { enabled: checked })}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="template-subject">Subject</Label>
                    <Input
                      id="template-subject"
                      value={draft.templates[selectedDefinition.id]?.subject ?? ''}
                      onChange={(event) => updateTemplate(selectedDefinition.id, { subject: event.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="template-cc">CC</Label>
                    <Input
                      id="template-cc"
                      value={formatEmailList(draft.templates[selectedDefinition.id]?.cc)}
                      onChange={(event) =>
                        updateTemplate(selectedDefinition.id, { cc: parseEmailList(event.target.value) })
                      }
                      placeholder="ops@example.com"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="template-bcc">BCC</Label>
                    <Input
                      id="template-bcc"
                      value={formatEmailList(draft.templates[selectedDefinition.id]?.bcc)}
                      onChange={(event) =>
                        updateTemplate(selectedDefinition.id, { bcc: parseEmailList(event.target.value) })
                      }
                      placeholder="archive@example.com"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="template-body">Body (HTML allowed)</Label>
                  <Textarea
                    id="template-body"
                    rows={7}
                    value={draft.templates[selectedDefinition.id]?.bodyHtml ?? ''}
                    onChange={(event) =>
                      updateTemplate(selectedDefinition.id, {
                        bodyHtml: event.target.value,
                        bodyText: event.target.value.replace(/<[^>]+>/g, ' '),
                      })
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label>Placeholders</Label>
                  <div className="flex flex-wrap gap-2">
                    {selectedDefinition.placeholders.map((placeholder) => (
                      <Badge key={placeholder} variant="outline">{`{{${placeholder}}}`}</Badge>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => runPreview(selectedDefinition.id)}
                    disabled={previewTemplate.isPending}
                  >
                    <Eye className="mr-2 h-4 w-4" />
                    Preview
                  </Button>
                </div>

                {preview ? (
                  <div className="space-y-3 rounded-lg border p-4">
                    <div>
                      <p className="text-xs font-semibold uppercase text-muted-foreground">Subject</p>
                      <p className="text-sm">{preview.subject}</p>
                    </div>
                    {[
                      'purchase_order_supplier',
                      'rfq_invite',
                      'sales_quotation_customer',
                      'supplier_return_notice',
                      'invoice_created',
                      'payment_received',
                    ].includes(selectedDefinition.id) ? (
                      <p className="text-xs text-muted-foreground">
                        A PDF of this document is attached automatically when the email is sent.
                      </p>
                    ) : null}
                    <div>
                      <p className="text-xs font-semibold uppercase text-muted-foreground">Email preview</p>
                      <iframe
                        title="Email HTML preview"
                        sandbox=""
                        srcDoc={preview.html}
                        className="mt-2 h-[420px] w-full rounded-md border bg-card"
                      />
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-muted-foreground">Plain text</p>
                      <pre className="whitespace-pre-wrap text-sm">{preview.text}</pre>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {view.kind === 'internal' ? (
            <Card>
              <CardHeader>
                <CardTitle>{INTERNAL_ALERT_META[view.key].label}</CardTitle>
                <CardDescription>{INTERNAL_ALERT_META[view.key].description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between rounded-lg border p-4">
                  <div>
                    <p className="font-medium">Email channel</p>
                    <p className="text-sm text-muted-foreground">Uses a simple internal alert email template.</p>
                  </div>
                  <Switch
                    checked={draft.internalAlerts[view.key].emailEnabled}
                    onCheckedChange={(checked) => updateInternalAlert(view.key, { emailEnabled: checked })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="internal-recipients">Recipients</Label>
                  <Input
                    id="internal-recipients"
                    value={formatEmailList(draft.internalAlerts[view.key].recipients)}
                    onChange={(event) =>
                      updateInternalAlert(view.key, { recipients: parseEmailList(event.target.value) })
                    }
                    placeholder={INTERNAL_ALERT_META[view.key].defaultRecipients}
                  />
                  <p className="text-xs text-muted-foreground">
                    Comma-separated emails or role tokens such as role:inventory, role:procurement, role:accounts.
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
