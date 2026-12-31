import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { FacebookSignInCancelled, signInWithFacebook } from '@/lib/facebook-sdk';
import type { MetaPage, MetaPages as Data } from '../types';
import { useConnectMeta, useLinkPage, useMetaPages, useRemovePage } from './hooks';

const counted = (page: MetaPage) =>
  [`${page.received} received`, page.waiting ? `${page.waiting} waiting` : '', page.failed ? `${page.failed} could not be read` : '', page.tests ? `${page.tests} test` : ''].filter(Boolean).join(', ');

/** The company's Facebook Pages: what people fill into a lead ad on Facebook or Instagram becomes a lead. */
export function MetaPages() {
  const pages = useMetaPages();
  return (
    <section aria-labelledby="meta-forms" className="mt-6 space-y-3">
      <h2 id="meta-forms" className="font-semibold">Facebook and Instagram forms</h2>
      <p className="text-sm text-muted-foreground">Connect your Facebook Page and choose the lead form that decides which shop gets its leads.</p>
      <QueryState query={pages} what="Facebook Pages" rows={2} cols={2}>
        {(data) => <Pages data={data} />}
      </QueryState>
    </section>
  );
}

function Pages({ data }: { data: Data }) {
  const connect = useConnectMeta();
  const { login } = data;
  const signIn = async () => {
    if (!login) return;
    try {
      const code = await signInWithFacebook(login.appId, login.configId);
      connect.mutate(code, {
        onSuccess: ({ added, taken }) => {
          if (taken.length) toast.error(`Connected to another company, so not added: ${taken.join(', ')}`);
          else toast.success(added ? 'Page connected. Choose its lead form.' : 'Signed in again');
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not connect the Page')),
      });
    } catch (error) {
      if (!(error instanceof FacebookSignInCancelled)) toast.error(error instanceof Error ? error.message : 'Could not open the Facebook sign-in');
    }
  };
  return (
    <>
      {login ? null : <p role="status" className="text-sm text-muted-foreground">Facebook sign-in is not set up on this server yet.</p>}
      {data.pages.length ? (
        <ul className="space-y-3">
          {data.pages.map((page) => <Row key={page.id} page={page} forms={data.forms} />)}
        </ul>
      ) : null}
      {login ? <Button type="button" variant="outline" loading={connect.isPending} onClick={() => void signIn()}>Connect a Facebook Page</Button> : null}
    </>
  );
}

function Row({ page, forms }: { page: MetaPage; forms: Data['forms'] }) {
  const link = useLinkPage();
  const remove = useRemovePage();
  const { confirm, confirmDialog } = useConfirm();
  const choose = (formId: string) => link.mutate({ id: page.id, formId: formId || null }, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save')) });
  const disconnect = async () => {
    if (!(await confirm({ title: `Disconnect ${page.name}?`, description: 'New leads of this Page are no longer taken. Leads you have stay.', confirmLabel: 'Disconnect', variant: 'destructive' }))) return;
    remove.mutate(page.id, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not disconnect')) });
  };
  return (
    <li className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 font-semibold wrap-anywhere">{page.name}</h3>
        <span className="text-muted-foreground">{counted(page)}</span>
        <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Disconnect ${page.name}`} loading={remove.isPending} onClick={() => void disconnect()}>Disconnect</Button>
      </div>
      {page.lastError ? <p className="text-destructive">Meta refused: {page.lastError}</p> : null}
      {forms.length ? (
        <ChoiceSelect aria-label={`Lead form for ${page.name}`} value={page.formId ?? ''} onValueChange={choose} emptyLabel="No form: leads are not taken" options={forms.map((form) => ({ value: form.id, label: form.name }))} />
      ) : (
        <p className="text-muted-foreground">Make a lead form first, then choose it here.</p>
      )}
      {confirmDialog}
    </li>
  );
}
