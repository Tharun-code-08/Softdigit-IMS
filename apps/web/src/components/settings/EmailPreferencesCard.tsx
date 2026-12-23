import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';
import { mergeIn, useOptimisticMutation } from '@/lib/optimistic';

type EmailGroup = { key: string; label: string; description: string; canTurnOff: boolean; enabled: boolean };
type EmailPreferences = { email: string; groups: EmailGroup[] };

const QUERY_KEY = ['email-preferences', 'me'];

type Change = { key: 'tips' | 'news'; on: boolean };
const TOAST: Record<Change['key'], string> = { tips: 'Product tips', news: 'News and offers' };

/**
 * Which emails you get (email plan slice 7, mail plan 3.1). Security, account and billing emails
 * always go, so they are shown without a switch; product tips, and news and offers, can each be
 * turned off and on on their own.
 */
export function EmailPreferencesCard() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => apiData<EmailPreferences>(await api.get('/email-preferences/me')),
  });

  const save = useOptimisticMutation({
    mutationFn: async ({ key, on }: Change) => apiData<EmailPreferences>(await api.put('/email-preferences/me', key === 'news' ? { news: on } : { productTips: on })),
    optimistic: ({ key, on }) => mergeIn(QUERY_KEY, key === 'news' ? { news: on } : { productTips: on }),
    onSuccess: (next, { key, on }) => {
      queryClient.setQueryData(QUERY_KEY, next);
      toast.success(`${TOAST[key]} turned ${on ? 'on' : 'off'}`);
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save your email choice. Try again.')),
  });

  return (
    <Card data-testid="email-preferences-card">
      <CardHeader>
        <CardTitle>Emails</CardTitle>
        <CardDescription>
          {data ? <>What SoftdigitIMS sends to {data.email}.</> : 'What SoftdigitIMS sends you.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {isError && <p role="alert" className="text-sm text-destructive">Could not load your email choices.</p>}
        {data && (
          <ul className="divide-y divide-border">
            {data.groups.map((group) => {
              const id = `email-group-${group.key}`;
              return (
                <li key={group.key} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <label htmlFor={group.canTurnOff ? id : undefined} className="text-sm font-medium text-foreground">
                      {group.label}
                    </label>
                    <p className="text-sm text-muted-foreground">{group.description}</p>
                  </div>
                  {group.canTurnOff ? (
                    <Switch
                      id={id}
                      checked={group.enabled}
                      disabled={save.isPending}
                      onCheckedChange={(checked) => save.mutate({ key: group.key === 'news' ? 'news' : 'tips', on: checked })}
                      aria-label={`${group.label} emails`}
                    />
                  ) : (
                    <Badge variant="secondary" className="shrink-0">Always on</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
