import { FEATURES } from '@/lib/crm-setup-editing';
import { InWords, Row, Rows, Switch, type EditorProps } from './parts';

export function FeaturesEditor({ setup, change }: EditorProps) {
  const { features } = setup;
  return (
    <>
      <Rows>
        <Row title="Leads, follow-ups and new customers" note="The CRM itself. It is switched on and off with the module">
          <Switch on locked label="Leads, follow-ups and new customers" />
        </Row>
        {FEATURES.map(({ key, label, note }) => (
          <Row key={key} title={label} note={note}>
            <Switch on={features[key]} label={label} onChange={(on) => change('features', { ...features, [key]: on })} />
          </Row>
        ))}
      </Rows>
      <InWords>Switching something off hides it and closes it for everybody in the company. Nothing is deleted: it is all there when you switch it on again.</InWords>
    </>
  );
}
