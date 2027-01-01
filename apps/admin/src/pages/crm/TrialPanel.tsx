import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { Select } from '@/components/ui/Select';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { crmSetupApi, type CrmSetup, type CrmShop, type SampleLead, type SampleResult } from '@/lib/crm-setup-api';
import { extraQuestions, inWords, sampleToSend } from '@/lib/crm-setup-editing';
import { inputClass } from './parts';

type Sample = Required<Omit<SampleLead, 'source'>> & Pick<SampleLead, 'source'>;

const FIELDS: { key: Exclude<keyof Sample, 'shopId' | 'source' | 'answers'>; label: string; type: 'text' | 'number' | 'date'; maxLength?: number }[] = [
  { key: 'need', label: 'Need', type: 'text', maxLength: 500 },
  { key: 'city', label: 'City', type: 'text', maxLength: 80 },
  { key: 'productGroup', label: 'Product group', type: 'text', maxLength: 100 },
  { key: 'budget', label: 'Budget (INR)', type: 'number' },
  { key: 'neededBy', label: 'Needed by', type: 'date' },
];

const inTwoWeeks = () => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

function firstSamples(shops: CrmShop[]): Sample[] {
  const shopId = shops[0]?.id ?? '';
  const empty = { shopId, city: '', productGroup: '', need: '', budget: '', neededBy: '', answers: {} };
  return [
    { ...empty, need: '20 office chairs', city: 'Chennai', budget: '75000', neededBy: inTwoWeeks() },
    { ...empty, need: 'Sofa set', city: 'Madurai' },
    empty,
  ];
}

/** Where made-up leads would go with the setup as it stands on the page, saved or not. */
export function TrialPanel({ companyId, setup, shops, blocked }: { companyId: string; setup: CrmSetup; shops: CrmShop[]; blocked: boolean }) {
  const [samples, setSamples] = useState(() => firstSamples(shops));
  const trial = useMutation({
    mutationFn: async (tried: { setup: CrmSetup; samples: Sample[] }) => ({ ...tried, results: await crmSetupApi.try(companyId, tried.setup, tried.samples.map((sample) => sampleToSend(sample, tried.setup.questions))) }),
  });
  // An answer belongs to what was asked: after a change it is no longer shown.
  const results = trial.data?.setup === setup && trial.data.samples === samples ? trial.data.results : null;
  const set = (index: number, patch: Partial<Sample>) => setSamples((all) => all.map((one, i) => (i === index ? { ...one, ...patch } : one)));

  return (
    <section aria-labelledby="crm-trial" className="card p-4 sm:p-5">
      <h2 id="crm-trial" className="text-base font-semibold text-slate-900">
        Try it with sample leads
      </h2>
      <p className="mt-0.5 text-sm text-slate-500">Uses what is on this page. Nothing is saved, and nobody gets a message.</p>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked && !trial.isPending) trial.mutate({ setup, samples });
        }}
      >
        <div className="mt-3 space-y-4">
          {samples.map((sample, i) => (
            <fieldset key={i} className="min-w-0 rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium text-slate-900">Sample lead {i + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="block min-w-0 text-xs font-medium text-slate-600">
                  Shop
                  <Select value={sample.shopId} onChange={(event) => set(i, { shopId: event.target.value })} className="mt-1 block w-full">
                    <option value="">No shop yet</option>
                    {shops.map((shop) => (
                      <option key={shop.id} value={shop.id}>
                        {shop.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="block min-w-0 text-xs font-medium text-slate-600">
                  Source
                  <Select value={sample.source ?? ''} onChange={(event) => set(i, { source: event.target.value })} className="mt-1 block w-full">
                    <option value="">Any</option>
                    {setup.sources.filter((one) => one.active).map((one) => (
                      <option key={one.key} value={one.key}>
                        {one.name}
                      </option>
                    ))}
                  </Select>
                </label>
                {FIELDS.map((field) => (
                  <label key={field.key} className="block min-w-0 text-xs font-medium text-slate-600">
                    {field.label}
                    <input
                      type={field.type}
                      min={field.type === 'number' ? 0 : undefined}
                      maxLength={field.maxLength}
                      value={sample[field.key]}
                      onChange={(event) => set(i, { [field.key]: event.target.value.slice(0, field.type === 'number' ? 20 : undefined) })}
                      className={`${inputClass} mt-1 font-normal`}
                    />
                  </label>
                ))}
                {extraQuestions(setup.questions).map(({ key, label }) => (
                  <label key={key} className="block min-w-0 text-xs font-medium text-slate-600">
                    {label}
                    <input value={sample.answers[key] ?? ''} maxLength={500} onChange={(event) => set(i, { answers: { ...sample.answers, [key]: event.target.value } })} className={`${inputClass} mt-1 font-normal`} />
                  </label>
                ))}
              </div>
              <div role="status">{results?.[i] && <Result result={results[i]} />}</div>
            </fieldset>
          ))}
        </div>
        {trial.isError && (
          <div className="mt-3">
            <InlineError error={trial.error} />
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="submit" disabled={blocked || trial.isPending} className={buttonClass('secondary')}>
            {trial.isPending ? 'Trying…' : 'Try these leads'}
          </button>
          {blocked && <span className="text-sm text-slate-600">First fix what is listed below.</span>}
        </div>
      </form>
    </section>
  );
}

function Result({ result }: { result: SampleResult }) {
  return (
    <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 border-t border-slate-200 pt-3 text-sm">
      <div>
        <dt className="text-xs text-slate-500">Goes to</dt>
        <dd className="text-slate-900">
          {result.goesTo ? `${inWords(result.goesTo)}${result.goesTo.length > 1 ? ', in turn' : ''} (rule ${result.rule})` : "Managers' list (no rule fits, or nobody in it works in this shop)"}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Qualified?</dt>
        <dd className="flex flex-wrap items-center gap-2 text-slate-900">
          <StatusBadge status="QUALIFIED" tone={result.qualified ? 'success' : 'warning'} label={result.qualified ? 'Yes' : 'Not yet'} />
          {result.missing.length > 0 && <span>Missing: {result.missing.join(', ')}</span>}
        </dd>
      </div>
    </dl>
  );
}
