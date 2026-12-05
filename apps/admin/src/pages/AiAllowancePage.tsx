import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { errorMessage } from '@/lib/api';
import { aiAllowanceApi, type AllowanceMember, type AllowanceTopUp, type TenantAllowance } from '@/lib/platform-api';

/** The allowance month follows India time, as the API counts it. */
const TZ = 'Asia/Kolkata';
const NEAR_PERCENT = 80;
const PRESETS = [500, 1000, 2000];

export const usd = (cents: number) => `USD ${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;
const monthName = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { month: 'long', timeZone: TZ });
const dayMonth = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: TZ });
/** Whole US dollars or cents typed in a box, as cents; NaN when it is not a number. */
const toCents = (text: string) => (text.trim() === '' ? NaN : Math.round(Number(text) * 100));

/**
 * A tenant's AI allowance. The company default applies to each member; a person in several companies gets the highest
 * of them. Top-ups add to one person's allowance for the current month only, when they ask. The people themselves see
 * only a percentage; amounts here are what the platform pays.
 */
export function AiAllowancePage() {
  const { companyId = '' } = useParams();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const query = useQuery({
    queryKey: ['ai-allowance', companyId, q, cursor ?? null],
    queryFn: () => aiAllowanceApi.get(companyId, { q, cursor }),
    retry: false,
  });
  const [topUpFor, setTopUpFor] = useState<AllowanceMember | null>(null);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold">AI allowance</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          What each person may spend on the AI assistant per month, across all their companies. People see only a percentage
          of their allowance; the amounts here are the platform&apos;s cost in US dollars. Every change is in the audit log.
        </p>
      </div>

      {query.isError && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{errorMessage(query.error)}</p>}
      {query.isPending && <p className="text-sm text-slate-600">Loading allowance…</p>}
      {query.data && (
        <>
          <CompanyDefault key={String(query.data.companyDefaultCents)} companyId={companyId} data={query.data} />
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Members this month</h3>
                <p className="text-xs text-slate-600">
                  {monthName(query.data.monthStart)} so far. Allowances and top-ups start again on {dayMonth(query.data.resetsAt)}.
                </p>
              </div>
              <form
                role="search"
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setCursors([]);
                  setQ(search.trim());
                }}
              >
                <input
                  type="search"
                  aria-label="Search members"
                  placeholder="Name or email"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="w-56 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                />
                <button type="submit" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">
                  Search
                </button>
              </form>
            </div>
            <Members companyId={companyId} members={query.data.members} onTopUp={setTopUpFor} searched={Boolean(q)} />
            {(cursors.length > 0 || query.data.nextCursor) && (
              <div className="flex justify-end gap-2 border-t border-slate-200 p-3 text-sm">
                <button
                  type="button"
                  disabled={cursors.length === 0}
                  onClick={() => setCursors((c) => c.slice(0, -1))}
                  className="rounded-md border border-slate-300 px-3 py-1 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!query.data.nextCursor}
                  onClick={() => query.data.nextCursor && setCursors((c) => [...c, query.data.nextCursor!])}
                  className="rounded-md border border-slate-300 px-3 py-1 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </section>
          {topUpFor && <TopUpDialog companyId={companyId} member={topUpFor} data={query.data} onClose={() => setTopUpFor(null)} />}
        </>
      )}
    </div>
  );
}

function CompanyDefault({ companyId, data }: { companyId: string; data: TenantAllowance }) {
  const client = useQueryClient();
  const [own, setOwn] = useState(data.companyDefaultCents !== null);
  const [amount, setAmount] = useState(data.companyDefaultCents !== null ? String(data.companyDefaultCents / 100) : '');
  const save = useMutation({
    mutationFn: (limitCents: number | null) => aiAllowanceApi.setDefault(companyId, limitCents),
    onSuccess: () => client.invalidateQueries({ queryKey: ['ai-allowance', companyId] }),
  });
  const cents = toCents(amount);
  const valid = !own || (Number.isInteger(cents) && cents >= 0 && cents <= 50_000);
  const current = data.companyDefaultCents === null ? `Platform default, ${usd(data.platformDefaultCents)}` : usd(data.companyDefaultCents);
  const unchanged = own ? cents === data.companyDefaultCents : data.companyDefaultCents === null;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">Company default</h3>
        <p className="text-sm text-slate-700">
          Now: <span className="font-medium">{current}</span> per member per month
        </p>
      </div>
      {/* Checked here, not by the browser: an amount left in the box must not block going back to the platform default. */}
      <form
        noValidate
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !unchanged) save.mutate(own ? cents : null);
        }}
      >
        <fieldset className="space-y-2 text-sm">
          <legend className="sr-only">Allowance for each member</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="allowance-default" checked={!own} onChange={() => setOwn(false)} className="accent-slate-900" />
            Use the platform default ({usd(data.platformDefaultCents)})
          </label>
          <label className="flex flex-wrap items-center gap-2">
            <input type="radio" name="allowance-default" checked={own} onChange={() => setOwn(true)} className="accent-slate-900" />
            Own default: USD
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={500}
              step={1}
              aria-label="Own default in US dollars"
              value={amount}
              onFocus={() => setOwn(true)}
              onChange={(event) => {
                setOwn(true);
                setAmount(event.target.value);
              }}
              className="w-24 rounded-md border border-slate-300 px-2 py-1 tabular-nums"
            />
            per member per month
          </label>
        </fieldset>
        <p className="text-xs text-slate-600">
          A person in several companies gets the highest allowance among them, so a default below {usd(data.platformDefaultCents)} only
          limits people whose other companies are lower too. USD 0 turns the assistant off for members with no other company.
        </p>
        {!valid && <p className="text-xs text-red-700">Enter whole dollars from 0 to 500.</p>}
        {save.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(save.error)}</p>}
        <button
          type="submit"
          disabled={!valid || unchanged || save.isPending}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {save.isPending ? 'Saving…' : 'Save default'}
        </button>
      </form>
    </section>
  );
}

function Members({
  companyId,
  members,
  onTopUp,
  searched,
}: {
  companyId: string;
  members: AllowanceMember[];
  onTopUp: (member: AllowanceMember) => void;
  searched: boolean;
}) {
  if (!members.length) {
    return <p className="px-4 py-8 text-center text-sm text-slate-600">{searched ? 'No member matches that search.' : 'This company has no members yet.'}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-600">
          <tr>
            <th className="px-4 py-2 font-medium">Person</th>
            <th className="px-4 py-2 font-medium">Used this month</th>
            <th className="px-4 py-2 font-medium">Top-ups this month</th>
            <th className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.userId} className="border-t border-slate-100 align-top">
              <td className="px-4 py-3">
                <div className="font-medium text-slate-900">{m.name}</div>
                <div className="text-xs text-slate-600">{m.email}</div>
                {m.status === 'suspended' && <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">Suspended</span>}
              </td>
              <td className="w-64 px-4 py-3">
                <UsageBar percent={m.percentUsed} />
                <div className="mt-1 text-xs tabular-nums text-slate-600">
                  {usd(m.spentCents)} of {usd(m.limitCents)}
                </div>
              </td>
              <td className="px-4 py-3">
                {m.topUps.length ? (
                  <ul className="space-y-1.5">
                    {m.topUps.map((t) => (
                      <TopUpItem key={t.id} companyId={companyId} member={m} topUp={t} />
                    ))}
                  </ul>
                ) : (
                  <span className="text-xs text-slate-500">None</span>
                )}
              </td>
              <td className="px-4 py-3 text-right">
                <button
                  type="button"
                  disabled={m.status !== 'active'}
                  title={m.status !== 'active' ? 'Only active members can get a top-up' : undefined}
                  onClick={() => onTopUp(m)}
                  className="whitespace-nowrap rounded-md border border-slate-300 px-2.5 py-1 text-sm hover:bg-slate-50 disabled:opacity-40"
                  aria-label={`Add top-up for ${m.name}`}
                >
                  Add top-up
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The share used: amber from 80%, red at 100%, always with the number in text. */
function UsageBar({ percent }: { percent: number }) {
  const tone = percent >= 100 ? 'bg-red-600' : percent >= NEAR_PERCENT ? 'bg-amber-500' : 'bg-slate-700';
  return (
    <div className="flex items-center gap-2">
      <div
        className="h-2 flex-1 rounded-full bg-slate-100"
        role="meter"
        aria-label="Allowance used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className={`h-2 rounded-full ${tone}`} style={{ width: `${Math.max(percent, percent > 0 ? 2 : 0)}%` }} />
      </div>
      <span className={`w-10 text-right text-xs font-medium tabular-nums ${percent >= 100 ? 'text-red-700' : 'text-slate-900'}`}>{percent}%</span>
    </div>
  );
}

function TopUpItem({ companyId, member, topUp }: { companyId: string; member: AllowanceMember; topUp: AllowanceTopUp }) {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const revoke = useMutation({
    mutationFn: () => aiAllowanceApi.revoke(companyId, member.userId, topUp.id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['ai-allowance', companyId] }),
  });
  const by = [topUp.grantedBy && `by ${topUp.grantedBy}`, !topUp.fromThisCompany && 'from another company'].filter(Boolean).join(', ');
  return (
    <li className="text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium tabular-nums text-slate-900">{usd(topUp.cents)}</span>
        <span className="text-slate-600">
          {dayMonth(topUp.grantedAt)}
          {by && ` ${by}`}
        </span>
        {topUp.fromThisCompany && !confirming && (
          <button type="button" className="text-slate-700 underline hover:text-slate-900" onClick={() => setConfirming(true)}>
            Revoke
          </button>
        )}
      </div>
      {topUp.note && <div className="mt-0.5 text-slate-600">“{topUp.note}”</div>}
      {confirming && (
        <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-2 py-1.5 text-amber-900">
          <span>Take back {usd(topUp.cents)} from {member.name}?</span>
          <button
            type="button"
            disabled={revoke.isPending}
            onClick={() => revoke.mutate()}
            className="rounded bg-amber-900 px-2 py-0.5 font-medium text-white disabled:opacity-50"
          >
            {revoke.isPending ? 'Revoking…' : 'Yes, revoke'}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="underline">
            Keep it
          </button>
          {revoke.isError && <span role="alert" className="w-full text-red-700">{errorMessage(revoke.error)}</span>}
        </div>
      )}
    </li>
  );
}

function TopUpDialog({ companyId, member, data, onClose }: { companyId: string; member: AllowanceMember; data: TenantAllowance; onClose: () => void }) {
  const client = useQueryClient();
  // Made once when the dialog opens: sending it twice (a double click, a retry) gives one top-up.
  const [requestId] = useState(() => crypto.randomUUID());
  const [choice, setChoice] = useState<number | 'custom'>(PRESETS[1]);
  const [custom, setCustom] = useState('');
  const [note, setNote] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  // isPending is set a render later; this stops a fast second click from sending again (the server would dedupe it anyway).
  const sending = useRef(false);
  const { minCents, maxCents, monthMaxCents } = data.topUpLimits;
  const given = member.topUps.reduce((sum, t) => sum + t.cents, 0);
  const cents = choice === 'custom' ? toCents(custom) : choice;
  const problem = !Number.isInteger(cents)
    ? 'Enter an amount in US dollars.'
    : cents < minCents || cents > maxCents
      ? `A top-up is from ${usd(minCents)} to ${usd(maxCents)}.`
      : given + cents > monthMaxCents
        ? `Top-ups this month can add up to ${usd(monthMaxCents)}; ${member.name} already has ${usd(given)}.`
        : null;
  const give = useMutation({
    mutationFn: () => aiAllowanceApi.topUp(companyId, member.userId, { cents, note: note.trim() || undefined, requestId }),
    onSettled: () => {
      sending.current = false;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['ai-allowance', companyId] });
      onClose();
    },
  });

  useEffect(() => {
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !give.isPending && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [give.isPending, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && !give.isPending && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="top-up-title" className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
        <h3 id="top-up-title" className="text-base font-semibold text-slate-900">
          Add to {member.name}&apos;s allowance
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          {usd(member.spentCents)} of {usd(member.limitCents)} used in {monthName(data.monthStart)}.
        </p>
        <form
          noValidate
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (problem || sending.current) return;
            sending.current = true;
            give.mutate();
          }}
        >
          <fieldset>
            <legend className="text-sm font-medium text-slate-900">Amount</legend>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Amount">
              {PRESETS.map((preset, i) => (
                <button
                  key={preset}
                  ref={i === 0 ? first : undefined}
                  type="button"
                  role="radio"
                  aria-checked={choice === preset}
                  onClick={() => setChoice(preset)}
                  className={`rounded-md border px-3 py-1.5 text-sm tabular-nums ${choice === preset ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 hover:bg-slate-50'}`}
                >
                  {usd(preset)}
                </button>
              ))}
              <label
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm ${choice === 'custom' ? 'border-slate-900' : 'border-slate-300'}`}
              >
                <span>Other: USD</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={minCents / 100}
                  max={maxCents / 100}
                  step="0.01"
                  aria-label="Other amount in US dollars"
                  value={custom}
                  onFocus={() => setChoice('custom')}
                  onChange={(event) => {
                    setChoice('custom');
                    setCustom(event.target.value);
                  }}
                  className="w-20 rounded border border-slate-300 px-1.5 py-0.5 tabular-nums"
                />
              </label>
            </div>
          </fieldset>
          <label className="block text-sm">
            <span className="font-medium text-slate-900">Note</span> <span className="text-slate-500">(optional, for the audit log)</span>
            <input
              type="text"
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Such as the request or ticket it answers"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5"
            />
          </label>
          {problem ? (
            <p className="text-sm text-red-700">{problem}</p>
          ) : (
            <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
              Adds {usd(cents)} for {monthName(data.monthStart)} only, making {usd(member.limitCents + cents)} this month. It ends on{' '}
              {dayMonth(data.resetsAt)}, when allowances start again. {member.name} is not told automatically.
            </p>
          )}
          {give.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(give.error)}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={give.isPending} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={Boolean(problem) || give.isPending}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              {give.isPending ? 'Adding…' : problem ? 'Add top-up' : `Add ${usd(cents)}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
