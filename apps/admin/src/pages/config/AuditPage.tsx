import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useParams } from 'react-router-dom';
import { DiffTable } from '@/components/DiffTable';
import { apiErrorInfo } from '@/lib/api';
import {
  actionLabel,
  adminEmail,
  auditBeforeAfter,
  platformAction,
  recordCode,
  structuralDiff,
  versionRange,
  type ConfigAuditEntry,
} from '@/lib/config-audit';
import { configApi } from '@/lib/platform-api';

/** The tenant's config audit trail, each entry expandable to what it changed (#181). */
export function AuditPage() {
  const { companyId = '' } = useParams();
  const audit = useInfiniteQuery({
    queryKey: ['config-audit', companyId],
    queryFn: ({ pageParam }) => configApi.audit(companyId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });

  if (audit.isPending) return <p className="text-slate-500">Loading audit trail…</p>;
  // A failed "load older changes" also puts the query in error, but keeps the pages
  // already loaded; only an empty first load replaces the list with the error.
  if (!audit.data) return <p role="alert" className="text-red-700">{apiErrorInfo(audit.error).message}</p>;

  const entries = audit.data.pages.flatMap((page) => page.items);
  if (entries.length === 0) return <p className="text-slate-500">No config changes have been recorded for this tenant yet.</p>;

  return (
    <section className="space-y-4">
      <p className="text-sm text-slate-600">
        Every change made to this tenant&apos;s configuration, newest first. Publishes and rollbacks show the full difference
        between the versions involved.
      </p>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {entries.map((entry) => (
          <AuditRow key={entry.id} companyId={companyId} entry={entry} />
        ))}
      </ul>
      {audit.isFetchNextPageError && (
        <p role="alert" className="text-sm text-red-700">
          {apiErrorInfo(audit.error).message}
        </p>
      )}
      {audit.hasNextPage ? (
        <button
          type="button"
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60"
          disabled={audit.isFetchingNextPage}
          onClick={() => void audit.fetchNextPage()}
        >
          {audit.isFetchingNextPage ? 'Loading older changes…' : 'Load older changes'}
        </button>
      ) : (
        <p className="text-sm text-slate-500">Start of the audit trail.</p>
      )}
    </section>
  );
}

function AuditRow({ companyId, entry }: { companyId: string; entry: ConfigAuditEntry }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const range = versionRange(entry);
  const subject = recordCode(entry) ?? entry.entityType;
  const who = adminEmail(entry) ?? entry.userId ?? 'unknown admin';

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-sm">
            <span className="font-medium">{actionLabel(platformAction(entry))}</span>
            <span className="ml-2 font-mono text-xs text-slate-500">{subject}</span>
            {range && (
              <span className="ml-2 text-xs text-slate-600">
                v{range.from} → v{range.to}
              </span>
            )}
          </p>
          <p className="text-xs text-slate-500">
            {new Date(entry.createdAt).toLocaleString()} · {who}
            {entry.ipAddress && ` · ${entry.ipAddress}`}
          </p>
        </div>
        <button
          type="button"
          className="text-sm text-slate-700 underline-offset-2 hover:underline"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Hide changes' : 'Show changes'}
        </button>
      </div>
      {open && (
        <div id={panelId}>
          {range ? <VersionChanges companyId={companyId} from={range.from} to={range.to} /> : <EntryChanges entry={entry} />}
        </div>
      )}
    </li>
  );
}

function EntryChanges({ entry }: { entry: ConfigAuditEntry }) {
  const { before, after } = auditBeforeAfter(entry);
  return <DiffTable changes={structuralDiff(before, after)} empty="This entry records no setting that changed." />;
}

/** Fetched only when opened: a publish's own row holds just the version numbers. */
function VersionChanges({ companyId, from, to }: { companyId: string; from: number; to: number }) {
  const diff = useQuery({ queryKey: ['diff', companyId, from, to], queryFn: () => configApi.diff(companyId, from, to) });
  if (diff.isPending) return <p className="text-sm text-slate-500">Loading changes…</p>;
  if (diff.isError) {
    return (
      <p role="alert" className="text-sm text-red-700">
        {apiErrorInfo(diff.error).message}
      </p>
    );
  }
  return <DiffTable changes={diff.data} empty={`v${from} and v${to} have the same settings.`} />;
}
