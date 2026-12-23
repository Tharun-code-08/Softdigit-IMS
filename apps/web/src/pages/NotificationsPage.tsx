import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Bell, ChevronDown, ChevronUp } from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/shared/page-header';
import { cn } from '@/lib/cn';
import {
  useNotificationConfig,
  useUpdateNotificationConfig,
  type NotificationChannel,
  type NotificationConfig,
  type NotificationSeverity,
} from '@/hooks/use-notifications';

const severityOptions: NotificationSeverity[] = ['URGENT', 'WARNING', 'ACTION', 'INFO'];
const channelOptions: NotificationChannel[] = ['Email', 'SMS', 'In-app', 'WhatsApp'];

/** "URGENT" → "Urgent"; the stored value stays the enum. */
function severityLabel(severity: NotificationSeverity) {
  return severity.charAt(0) + severity.slice(1).toLowerCase();
}

function severityDotClass(severity: NotificationSeverity) {
  if (severity === 'URGENT') return 'bg-red-500';
  if (severity === 'WARNING') return 'bg-amber-500';
  if (severity === 'ACTION') return 'bg-emerald-500';
  return 'bg-blue-500';
}

export function NotificationsPage() {
  const configQuery = useNotificationConfig();
  const updateMutation = useUpdateNotificationConfig();
  const [draft, setDraft] = useState<NotificationConfig | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const config = useMemo(() => draft ?? configQuery.data ?? null, [draft, configQuery.data]);

  const toggleGroup = (groupId: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const updateRuleField = (
    groupIndex: number,
    ruleIndex: number,
    field: 'title' | 'notifyTo' | 'severity',
    value: string,
  ) => {
    if (!config) return;
    const next: NotificationConfig = {
      ...config,
      groups: config.groups.map((group, gIdx) =>
        gIdx !== groupIndex
          ? group
          : {
              ...group,
              rules: group.rules.map((rule, rIdx) =>
                rIdx !== ruleIndex ? rule : { ...rule, [field]: value },
              ),
            },
      ),
    };
    setDraft(next);
  };

  const toggleRuleChannel = (groupIndex: number, ruleIndex: number, channel: NotificationChannel) => {
    if (!config) return;
    const next: NotificationConfig = {
      ...config,
      groups: config.groups.map((group, gIdx) =>
        gIdx !== groupIndex
          ? group
          : {
              ...group,
              rules: group.rules.map((rule, rIdx) => {
                if (rIdx !== ruleIndex) return rule;
                const exists = rule.channels.includes(channel);
                const channels = exists
                  ? rule.channels.filter((entry) => entry !== channel)
                  : [...rule.channels, channel];
                return { ...rule, channels: channels.length ? channels : ['In-app'] };
              }),
            },
      ),
    };
    setDraft(next);
  };

  const onSave = async () => {
    if (!config) return;
    try {
      await updateMutation.mutateAsync(config);
      toast.success('Notification settings saved');
      setDraft(null);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ??
        'Failed to save notification settings';
      toast.error(msg);
    }
  };

  return (
    <AppLayout active="Notifications">
      <div className="space-y-4 max-md:flex max-md:flex-col">
        <Link to="/notifications" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Notifications
        </Link>
        {/* Phones: the header is unboxed so Save can stick above the tab bar, after the rules. */}
        <PageHeader className="max-md:contents max-md:[&>div:last-child]:contents" title="Notification settings" description="Configure alert rules and channels by module.">
          <Button className="max-md:sticky max-md:bottom-[calc(var(--m-nav-h)+var(--m-safe-bottom)+12px)] max-md:z-20 max-md:order-last max-md:mr-[68px] max-md:min-h-11 max-md:flex-none! max-md:shadow-lg" onClick={onSave} disabled={!config || updateMutation.isPending}>
            {updateMutation.isPending ? 'Saving…' : 'Save settings'}
          </Button>
        </PageHeader>

        <div role="group" className="flex flex-wrap gap-4 rounded-xl border bg-card p-3 text-sm max-md:justify-between max-md:gap-2 max-md:text-xs" aria-label="Severity key">
          {severityOptions.map((severity) => (
            <div key={severity} className="flex items-center gap-2">
              <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-full', severityDotClass(severity))} />
              <span>{severityLabel(severity)}</span>
            </div>
          ))}
        </div>

        <p className="text-xs text-muted-foreground">
          WhatsApp messages need provider and template approval before they can be sent; in-app notifications are always used as a fallback.
        </p>

        {configQuery.isLoading ? (
          <Card className="p-4 text-sm text-muted-foreground">Loading notification settings...</Card>
        ) : !config || config.groups.length === 0 ? (
          <Card className="p-4 text-sm text-muted-foreground">No notification configuration found.</Card>
        ) : (
          config.groups.map((group, gIdx) => {
            const open = openGroups[group.id] ?? true;
            return (
              <Card key={group.id} className="overflow-hidden">
                <button
                  type="button"
                  className="flex w-full items-center justify-between border-b px-4 py-3 text-left"
                  aria-expanded={open}
                  onClick={() => toggleGroup(group.id)}
                >
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">{group.title}</p>
                      <p className="text-xs text-muted-foreground">{group.moduleTags.join(' · ')}</p>
                    </div>
                  </div>
                  {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                </button>

                {open && (
                  <div className="space-y-4 p-4">
                    {group.rules.map((rule, rIdx) => (
                      <div key={rule.id} className="space-y-2 rounded-lg border p-3 max-md:rounded-none max-md:border-0 max-md:p-0 max-md:not-first:border-t max-md:not-first:pt-4">
                        <div className="flex items-center gap-2">
                          <span aria-hidden="true" className={cn('h-2.5 w-2.5 shrink-0 rounded-full', severityDotClass(rule.severity))} />
                          <Input
                            aria-label="Rule name"
                            value={rule.title}
                            onChange={(e) => updateRuleField(gIdx, rIdx, 'title', e.target.value)}
                          />
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="space-y-1">
                            <Label htmlFor={`notify-${rule.id}`}>Notifies</Label>
                            <Input
                              id={`notify-${rule.id}`}
                              value={rule.notifyTo}
                              onChange={(e) => updateRuleField(gIdx, rIdx, 'notifyTo', e.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label id={`severity-${rule.id}`}>Severity</Label>
                            <div className="flex flex-wrap gap-2 max-md:*:flex-auto" role="group" aria-labelledby={`severity-${rule.id}`}>
                              {severityOptions.map((severity) => (
                                <Button
                                  key={severity}
                                  type="button"
                                  variant={rule.severity === severity ? 'default' : 'outline'}
                                  size="sm"
                                  aria-pressed={rule.severity === severity}
                                  onClick={() => updateRuleField(gIdx, rIdx, 'severity', severity)}
                                >
                                  {severityLabel(severity)}
                                </Button>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <Label id={`channels-${rule.id}`}>Channels</Label>
                          <div className="flex flex-wrap gap-2 max-md:*:flex-auto" role="group" aria-labelledby={`channels-${rule.id}`}>
                            {channelOptions.map((channel) => (
                              <Button
                                key={channel}
                                type="button"
                                size="sm"
                                variant={rule.channels.includes(channel) ? 'default' : 'outline'}
                                aria-pressed={rule.channels.includes(channel)}
                                onClick={() => toggleRuleChannel(gIdx, rIdx, channel)}
                              >
                                {channel}
                                {channel === 'WhatsApp' ? ' (approval needed)' : ''}
                              </Button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })
        )}
      </div>
    </AppLayout>
  );
}
