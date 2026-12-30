import { StatusBadge } from '@/components/ui/StatusBadge';
import { keyFromName, MOST, NAME_LENGTH, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { AddByName, inputClass, RemoveButton, Row, Rows, Switch, type EditorProps } from './parts';

/** Sources that come with the next step: shown, so nobody adds them by hand. */
const NEXT_STEP = ['WhatsApp', 'Website form', 'Google ads', 'Facebook and Instagram ads'];

export function SourcesEditor({ setup, live, change }: EditorProps) {
  const { sources } = setup;
  return (
    <>
      <Rows>
        {sources.map((source, i) => (
          <Row
            key={source.key}
            title={<input aria-label={`Name of source ${i + 1}`} value={source.name} maxLength={NAME_LENGTH} onChange={(e) => change('sources', replacedAt(sources, i, { ...source, name: e.target.value }))} className={inputClass} />}
          >
            {!live.sources.some((one) => one.key === source.key) && <RemoveButton name={source.name} onClick={() => change('sources', removedAt(sources, i))} />}
            <Switch on={source.active} label={source.name || `Source ${i + 1}`} onChange={(active) => change('sources', replacedAt(sources, i, { ...source, active }))} />
          </Row>
        ))}
        {NEXT_STEP.map((name) => (
          <Row key={name} title={name}>
            <StatusBadge status="STEP" label="Step 2" />
          </Row>
        ))}
      </Rows>
      <AddByName
        label="New source"
        button="Add a source"
        existing={[...sources.map((one) => one.name), ...NEXT_STEP]}
        full={sources.length >= MOST.sources}
        onAdd={(name) => change('sources', [...sources, { key: keyFromName(name, sources.map((one) => one.key), 'source'), name, active: true }])}
      />
    </>
  );
}
