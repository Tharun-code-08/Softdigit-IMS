import { Select } from '@/components/ui/Select';
import { InWords, Row, Rows, Switch, type EditorProps } from './parts';

export function WhatsAppEditor({ setup, shops, change }: EditorProps) {
  const { whatsapp, features } = setup;
  const shop = whatsapp.shopId;
  return (
    <>
      <label className="block text-sm font-medium text-slate-900">
        A new chat goes to
        <Select value={shop ?? ''} onChange={(event) => change('whatsapp', { ...whatsapp, shopId: event.target.value || null })} className="mt-1 block w-full sm:w-72">
          <option value="">The company list, until somebody gives it to a shop</option>
          {shop && !shops.some((one) => one.id === shop) && <option value={shop}>A shop that is gone</option>}
          {shops.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </Select>
      </label>
      <Rows>
        <Row title="Ask the person which branch" note="A list of the shops, sent once to somebody new when no shop is chosen above. WhatsApp counts it as a message">
          <Switch on={whatsapp.askBranch} label="Ask the person which branch" onChange={(askBranch) => change('whatsapp', { ...whatsapp, askBranch })} />
        </Row>
      </Rows>
      <InWords>
        A company with one shop needs neither. {features.inbox ? 'The inbox is on.' : 'The inbox is off: switch it on under “Which features are on?”.'}
      </InWords>
    </>
  );
}
