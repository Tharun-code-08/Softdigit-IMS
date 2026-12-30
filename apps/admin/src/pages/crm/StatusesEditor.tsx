import { useState } from 'react';
import { Select } from '@/components/ui/Select';
import type { CrmStatusKind } from '@/lib/crm-setup-api';
import { keyFromName, MOST, moved, NAME_LENGTH, removedAt, replacedAt, setByProgram, STATUS_KIND } from '@/lib/crm-setup-editing';
import { AddByName, inputClass, MoveButtons, RemoveButton, Row, Rows, Switch, type EditorProps } from './parts';

export function StatusesEditor({ setup, live, change }: EditorProps) {
  const { statuses } = setup;
  const [kind, setKind] = useState<CrmStatusKind>('WORKING');
  return (
    <>
      <Rows>
        {statuses.map((status, i) => {
          const name = status.name || `Status ${i + 1}`;
          const fixed = setByProgram(status.key);
          return (
            <Row
              key={status.key}
              title={<input aria-label={`Name of status ${i + 1}`} value={status.name} maxLength={NAME_LENGTH} onChange={(e) => change('statuses', replacedAt(statuses, i, { ...status, name: e.target.value }))} className={inputClass} />}
              note={fixed ? `${STATUS_KIND[status.kind]}. The program sets this one, so it stays on.` : STATUS_KIND[status.kind]}
            >
              {!live.statuses.some((one) => one.key === status.key) && <RemoveButton name={name} onClick={() => change('statuses', removedAt(statuses, i))} />}
              <MoveButtons name={name} first={i === 0} last={i === statuses.length - 1} onMove={(by) => change('statuses', moved(statuses, i, by))} />
              <Switch on={status.active} label={name} locked={fixed} onChange={(active) => change('statuses', replacedAt(statuses, i, { ...status, active }))} />
            </Row>
          );
        })}
      </Rows>
      <AddByName
        label="New status"
        button="Add a status"
        existing={statuses.map((one) => one.name)}
        full={statuses.length >= MOST.statuses}
        onAdd={(name) => change('statuses', [...statuses, { key: keyFromName(name, statuses.map((one) => one.key), 'status'), name, kind, active: true }])}
      >
        <label className="block text-sm font-medium text-slate-900">
          What it means
          <Select value={kind} onChange={(e) => setKind(e.target.value as CrmStatusKind)} className="mt-1 block w-48">
            <option value="WORKING">{STATUS_KIND.WORKING}</option>
            <option value="CLOSED">{STATUS_KIND.CLOSED}</option>
          </Select>
        </label>
      </AddByName>
      <p className="mt-2 text-xs text-slate-500">What a status means cannot be changed later. Add a new one and switch the old one off.</p>
    </>
  );
}
