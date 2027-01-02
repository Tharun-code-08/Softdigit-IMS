import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ReasonedAction, Section, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { monitoringApi, type PhoneSwitch } from '@/lib/monitoring-api';

/** The sections of the phone app that can be switched off; the keys are the server's. */
const SECTIONS = [
  { key: 'pos', label: 'Point of sale' },
  { key: 'customer-returns', label: 'Customer returns' },
  { key: 'quotations', label: 'Quotations' },
  { key: 'supplier-returns', label: 'Supplier returns' },
  { key: 'eway-bills', label: 'E-way bills' },
  { key: 'money-approvals', label: 'Money approvals' },
  { key: 'assistant', label: 'Assistant' },
  { key: 'assistant-lists', label: 'Assistant lists' },
  { key: 'assistant-photos', label: 'Assistant photos' },
  { key: 'assistant-voice', label: 'Assistant voice' },
  { key: 'sign-up', label: 'Sign-up' },
  { key: 'hr', label: 'HR' },
];
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Which parts of the phone app are off, for every build or only for builds older than a version. */
export function PhoneSwitches({ stored }: { stored: PhoneSwitch[] }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<PhoneSwitch[] | null>(null);
  const [saving, setSaving] = useState(false);
  const switches = draft ?? stored;
  const change = (section: string, next: PhoneSwitch | null) => setDraft([...switches.filter((s) => s.section !== section), ...(next ? [next] : [])]);
  const unreadable = switches.some((s) => s.below !== null && !VERSION.test(s.below));

  return (
    <Section title="Phone app sections" description="Turn off a part of the phone app for every build, or only for builds older than a version. The website and the desktop app are not affected.">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSaving(true);
        }}
      >
        <Table caption="Phone app sections" head={<><th className={th}>Section</th><th className={th}>Off</th><th className={th}>Only below version</th></>}>
          {SECTIONS.map(({ key, label }) => {
            const row = switches.find((s) => s.section === key);
            return (
              <tr key={key}>
                <td className={td}>{label}</td>
                <td className={td}>
                  <input type="checkbox" aria-label={`Switch off ${label}`} checked={Boolean(row)} onChange={(e) => change(key, e.target.checked ? { section: key, below: null } : null)} />
                </td>
                <td className={td}>
                  <input
                    aria-label={`${label}: only below version`}
                    placeholder="every version"
                    disabled={!row}
                    value={row?.below ?? ''}
                    onChange={(e) => change(key, { section: key, below: e.target.value.trim() || null })}
                    className="w-32 rounded-md border border-slate-300 px-2 py-1"
                  />
                </td>
              </tr>
            );
          })}
        </Table>
        {unreadable && <p className="text-sm text-red-700">Write a version as three numbers, like 2.4.0.</p>}
        <button type="submit" disabled={!draft || unreadable} className={buttonClass('secondary')}>
          Save sections…
        </button>
      </form>
      {saving && (
        <ReasonedAction
          title="Save the phone app sections?"
          confirmLabel="Save"
          tone="danger"
          run={(reason, requestId) => monitoringApi.setPhoneSwitches({ switches, reason, requestId })}
          onDone={() => {
            setSaving(false);
            setDraft(null);
            void qc.invalidateQueries({ queryKey: ['ops', 'releases'] });
          }}
          onCancel={() => setSaving(false)}
        >
          <p className="text-sm text-slate-700">Phones hide what is switched off within 5 minutes, or at once when the app is opened again.</p>
        </ReasonedAction>
      )}
    </Section>
  );
}
