import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '@/lib/api';
import { supportApi, type HelpArticleListItem, type HelpSaveInput, type HelpStatus } from '@/lib/support-api';
import { Skeleton } from '@/components/ui/Skeleton';
import { InlineError } from '@/components/ui/InlineError';
import { buttonClass } from '@/components/ui/button';
import { useToast } from '@/components/ui/Toast';
import { timeAgo } from './support-ui';
import { Select } from '@/components/ui/Select';

const STATUS_LABEL: Record<HelpStatus, string> = { PUBLISHED: 'published (the bot answers from it)', DRAFT: 'draft (not searchable)', ARCHIVED: 'archived (hidden)' };
const STATUS_CLASS: Record<HelpStatus, string> = {
  PUBLISHED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  DRAFT: 'bg-slate-100 text-slate-600 ring-slate-200',
  ARCHIVED: 'bg-amber-50 text-amber-800 ring-amber-200',
};

/** What the editor holds while it is open: the fields, plus the id an existing article keeps. */
type Draft = HelpSaveInput & { id?: string; slugLocked?: boolean };

/**
 * The knowledge base: every guide the support assistant can quote, editable without a deploy. Saving keeps the previous
 * content as a revision; archiving (never deleting) keeps the bot's old citations readable.
 */
export function SupportHelpPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<HelpStatus | ''>('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const list = useQuery({ queryKey: ['support', 'help', statusFilter], queryFn: () => supportApi.helpList(statusFilter || undefined) });

  const refresh = () => void client.invalidateQueries({ queryKey: ['support', 'help'] });
  const save = useMutation({
    mutationFn: async (input: Draft) =>
      input.id ? supportApi.helpUpdate(input.id, input) : supportApi.helpCreate(input),
    onSuccess: () => {
      setDraft(null);
      refresh();
      toast.show('Saved. The assistant picks it up within a minute.', 'success');
    },
    onError: (err) => toast.show(errorMessage(err), 'error'),
  });

  const openNew = () => setDraft({ title: '', category: '', keywords: [], summary: '', steps: [''], status: 'DRAFT', sortOrder: 100 });
  const openEdit = (row: HelpArticleListItem) => {
    void (async () => {
      try {
        const detail = await supportApi.helpGet(row.id);
        setDraft({ id: detail.id, slugLocked: true, title: detail.title, category: detail.category ?? '', keywords: detail.keywords, summary: detail.summary ?? '', steps: detail.steps, status: detail.status, sortOrder: detail.sortOrder });
      } catch (err) {
        toast.show(errorMessage(err), 'error');
      }
    })();
  };

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Help articles</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            What the support assistant searches and quotes. Publish to make an article searchable; keep drafts to work on it. Older versions are kept as revisions.
          </p>
        </div>
        <button type="button" className={buttonClass('primary', 'sm')} onClick={openNew}>
          New article
        </button>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="block text-xs font-medium text-slate-600">Status</span>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as HelpStatus | '')} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
            <option value="">All</option>
            {(Object.keys(STATUS_LABEL) as HelpStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {list.isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : list.error ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Help articles</caption>
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="py-2 pr-4 font-medium">Title</th>
              <th className="py-2 pr-4 font-medium">Id</th>
              <th className="py-2 pr-4 font-medium">Category</th>
              <th className="py-2 pr-4 font-medium">Status</th>
              <th className="py-2 pr-4 font-medium">Revision</th>
              <th className="py-2 pr-4 font-medium">Updated</th>
              <th className="py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td className="py-2 pr-4 font-medium text-slate-900">{row.title}</td>
                <td className="py-2 pr-4 font-mono text-xs text-slate-600">{row.slug}</td>
                <td className="py-2 pr-4">{row.category ?? <span className="text-slate-400">–</span>}</td>
                <td className="py-2 pr-4">
                  <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_CLASS[row.status]}`}>{row.status.toLowerCase()}</span>
                </td>
                <td className="py-2 pr-4 text-slate-600">r{row.revision}</td>
                <td className="py-2 pr-4 text-slate-500" title={row.updatedBy?.name ?? undefined}>
                  {timeAgo(row.updatedAt)}
                </td>
                <td className="py-2 text-right">
                  <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => openEdit(row)}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {draft && <HelpEditor draft={draft} busy={save.isPending} onClose={() => setDraft(null)} onSave={(input) => save.mutate(input)} />}
    </section>
  );
}

/** The article editor: one step per line; the id is fixed once created (it is the bot's citation). */
function HelpEditor({ draft, busy, onClose, onSave }: { draft: Draft; busy: boolean; onClose: () => void; onSave: (input: Draft) => void }) {
  const [slug, setSlug] = useState(draft.slugLocked ? '' : slugify(draft.title));
  const [title, setTitle] = useState(draft.title);
  useEffect(() => {
    if (!draft.slugLocked) setSlug(slugify(title));
  }, [title, draft.slugLocked]);
  const [category, setCategory] = useState(draft.category ?? '');
  const [keywords, setKeywords] = useState(draft.keywords.join(', '));
  const [summary, setSummary] = useState(draft.summary ?? '');
  const [steps, setSteps] = useState(draft.steps.join('\n'));
  const [status, setStatus] = useState<HelpStatus>(draft.status);
  const [sortOrder, setSortOrder] = useState(draft.sortOrder ?? 100);

  const stepList = steps.split('\n').map((s) => s.trim()).filter(Boolean);
  const keywordList = keywords.split(',').map((k) => k.trim()).filter(Boolean);
  const valid = title.trim() && stepList.length > 0;

  return (
    <div role="dialog" aria-label={draft.id ? 'Edit article' : 'New article'} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4">
      <form
        className="w-full max-w-2xl space-y-3 rounded-xl bg-white p-5 shadow-xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onSave({
            ...(draft.id ? { id: draft.id } : {}),
            title: title.trim(),
            category: category.trim() || null,
            keywords: keywordList,
            summary: summary.trim() || null,
            steps: stepList,
            status,
            sortOrder,
            ...(draft.id ? {} : { slug: slug.trim() || undefined }),
          });
        }}
      >
        <h2 className="text-lg font-semibold">{draft.id ? 'Edit article' : 'New help article'}</h2>
        <label className="block text-sm">
          <span className="text-xs font-medium text-slate-600">Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" required />
        </label>
        {!draft.slugLocked && (
          <label className="block text-sm">
            <span className="text-xs font-medium text-slate-600">Id (the citation the assistant uses; letters, numbers, dashes)</span>
            <input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-'))} maxLength={60} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm" />
          </label>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="text-xs font-medium text-slate-600">Category</span>
            <input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={40} placeholder="warehouse, sales…" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" />
          </label>
          <label className="block text-sm">
            <span className="text-xs font-medium text-slate-600">Search keywords (comma-separated)</span>
            <input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="GR, delivery, inward" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" />
          </label>
          <label className="block text-sm">
            <span className="text-xs font-medium text-slate-600">Order</span>
            <input type="number" min={0} value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" />
          </label>
        </div>
        <label className="block text-sm">
          <span className="text-xs font-medium text-slate-600">Summary (one sentence first)</span>
          <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={300} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm">
          <span className="text-xs font-medium text-slate-600">Steps (one per line)</span>
          <textarea value={steps} onChange={(e) => setSteps(e.target.value)} rows={8} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm" />
        </label>
        <label className="block text-sm">
          <span className="text-xs font-medium text-slate-600">Status</span>
          <Select value={status} onChange={(e) => setStatus(e.target.value as HelpStatus)} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
            {(Object.keys(STATUS_LABEL) as HelpStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={buttonClass('secondary', 'sm')} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={buttonClass('primary', 'sm')} disabled={!valid || busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
