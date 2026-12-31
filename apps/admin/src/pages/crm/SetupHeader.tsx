import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Select } from '@/components/ui/Select';
import type { CrmPack, CrmSetup, SetupOverview } from '@/lib/crm-setup-api';
import { packName, REASON_LENGTH, versionInWords } from '@/lib/crm-setup-editing';
import { formatDate } from '@/lib/format';
import { configApi } from '@/lib/platform-api';
import type { Outcome } from './useCrmSetup';

type Props = {
  companyId: string;
  overview: SetupOverview;
  /** The setup as the page shows it, edits included. */
  setup: CrmSetup;
  busy: boolean;
  onPack: (pack: string) => Promise<Outcome>;
  onGoBack: (version: number, reason: string) => Promise<Outcome>;
  error: string | null;
};

export function SetupHeader({ companyId, overview, setup, busy, onPack, onGoBack, error }: Props) {
  const [choosing, setChoosing] = useState(false);
  const [picking, setPicking] = useState(false);
  const { live, packs } = overview;
  const latest = packs.find((one) => one.key === setup.pack);
  // The published configuration, not the modules draft: this is what the shop has now.
  const effective = useQuery({ queryKey: ['effective', companyId, '', ''], queryFn: () => configApi.effective(companyId, {}) });
  const on = effective.data ? (effective.data.config.modules.crm?.enabled ? 'On' : 'Off') : effective.isError ? 'Not known' : 'Loading…';
  const previous = live.version - 1;

  return (
    <div className="card flex flex-wrap items-center gap-x-7 gap-y-3 p-4">
      <Fact label="CRM for this customer">
        {on}{' '}
        <Link to={`/tenants/${companyId}/modules`} className="ml-1 text-sm font-normal text-primary underline">
          Switch it in Modules
        </Link>
      </Fact>
      <Fact label="Live setup">{live.version === 0 ? 'Starter pack, not changed yet' : `Version ${live.version}, since ${formatDate(live.publishedAt)}`}</Fact>
      <Fact label="Started from pack">
        {latest?.name ?? packName(setup.pack)}
        {latest && latest.version > setup.packVersion && <span className="ml-1 text-sm font-normal text-amber-800">A newer version is there</span>}
      </Fact>
      {packs.length > 0 && (
        <button type="button" disabled={busy} onClick={() => setPicking(true)} className={buttonClass('secondary', 'md', 'sm:ml-auto')}>
          Use a pack
        </button>
      )}
      {live.version > 0 && (
        <button type="button" disabled={busy} onClick={() => setChoosing(true)} className={buttonClass('secondary', 'md', packs.length > 0 ? '' : 'sm:ml-auto')}>
          Go back to {versionInWords(previous)}
        </button>
      )}
      {picking && (
        <PackDialog
          packs={packs}
          current={setup.pack}
          busy={busy}
          onCancel={() => setPicking(false)}
          onConfirm={async (pack) => {
            await onPack(pack);
            setPicking(false);
          }}
        />
      )}
      {choosing && (
        <GoBackDialog
          overview={overview}
          busy={busy}
          error={error}
          onCancel={() => setChoosing(false)}
          onConfirm={async (version, reason) => {
            // When somebody else was first, the page behind the dialog offers to load again.
            if ((await onGoBack(version, reason)) !== 'failed') setChoosing(false);
          }}
        />
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-sm font-semibold text-slate-900">{children}</p>
    </div>
  );
}

function PackDialog({ packs, current, busy, onCancel, onConfirm }: { packs: CrmPack[]; current: string; busy: boolean; onCancel: () => void; onConfirm: (pack: string) => void }) {
  const [pack, setPack] = useState(current);
  return (
    <ConfirmDialog title="Use a pack" confirmLabel="Use this pack" busy={busy} onCancel={onCancel} onConfirm={() => onConfirm(pack)}>
      <label className="block font-medium text-slate-900">
        Kind of business
        <Select value={pack} onChange={(event) => setPack(event.target.value)} className="mt-1 block w-full">
          {packs.map((one) => (
            <option key={one.key} value={one.key}>
              {one.key === current ? `${one.name} (in use)` : one.name}
            </option>
          ))}
        </Select>
      </label>
      <p className="mt-3">What the shop changed stays as it is. Nothing is removed: what the new pack does not use is switched off.</p>
      <p className="mt-2">The pack is only put on this page. The shop sees nothing until you save the draft and publish it.</p>
    </ConfirmDialog>
  );
}

function GoBackDialog({ overview, busy, error, onCancel, onConfirm }: { overview: SetupOverview; busy: boolean; error: string | null; onCancel: () => void; onConfirm: (version: number, reason: string) => void }) {
  const { live, draft, versions } = overview;
  // The list holds published versions only; the starter pack is version 0.
  const older = [...versions.filter((one) => one.version < live.version), { version: 0, publishedAt: null, reason: null }];
  const [version, setVersion] = useState(older[0].version);
  const [short, setShort] = useState(false);
  const why = older.find((one) => one.version === version)?.reason;
  return (
    <ConfirmDialog
      title="Go back to an older version"
      confirmLabel={`Go back to ${versionInWords(version)}`}
      tone="danger"
      busy={busy}
      reason={{ label: 'Why?', required: true, maxLength: REASON_LENGTH.max }}
      error={short ? 'Say why in a few words.' : error}
      onCancel={onCancel}
      onConfirm={(reason) => {
        setShort(reason.length < REASON_LENGTH.min);
        if (reason.length >= REASON_LENGTH.min) onConfirm(version, reason);
      }}
    >
      <label className="block font-medium text-slate-900">
        Version
        <Select value={version} onChange={(event) => setVersion(Number(event.target.value))} className="mt-1 block w-full">
          {older.map((one) => (
            <option key={one.version} value={one.version}>
              {one.version === 0 ? 'Starter pack' : `Version ${one.version}, ${formatDate(one.publishedAt)}`}
            </option>
          ))}
        </Select>
      </label>
      {why && <p className="mt-1 break-words text-slate-500">Published because: {why}</p>}
      <p className="mt-3">
        The shop works with it at once, as version {live.version + 1}. Leads that exist keep their status and owner. Sources, statuses, fields and questions added since then stay, switched off.
      </p>
      <p className="mt-2">Features go back too: one that was off then, such as Deals, is off again and its pages are hidden. Nothing in it is deleted.</p>
      {draft && <p className="mt-2">The draft stays. Check it and save it again before you publish it.</p>}
    </ConfirmDialog>
  );
}
