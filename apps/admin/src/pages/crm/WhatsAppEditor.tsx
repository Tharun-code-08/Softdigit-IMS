import { Select } from '@/components/ui/Select';
import { InWords, inputClass, Row, Rows, Switch, type EditorProps } from './parts';

export function WhatsAppEditor({ setup, shops, change }: EditorProps) {
  const { whatsapp, features, emailOffers } = setup;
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
        <Row title="What one campaign message costs, in rupees" note="As Meta charges it. It is shown before a campaign is approved. Left empty, no campaign can be sent">
          <input
            type="number"
            min={0}
            max={1000}
            step="0.0001"
            aria-label="What one campaign message costs, in rupees"
            className={`${inputClass} !w-28`}
            value={whatsapp.campaignRate ?? ''}
            onChange={(event) => change('whatsapp', { ...whatsapp, campaignRate: event.target.value === '' ? null : Math.min(1000, Math.max(0, Number(event.target.value))) })}
          />
        </Row>
        <Row title="People campaigns may write to in 24 hours" note="Meta starts a new business at 250 and raises it later. Set it below what Meta allows, so that staff can still write first">
          <input
            type="number"
            min={1}
            max={100_000}
            aria-label="People campaigns may write to in 24 hours"
            className={`${inputClass} !w-28`}
            value={whatsapp.campaignsADay}
            onChange={(event) => change('whatsapp', { ...whatsapp, campaignsADay: Math.min(100_000, Math.max(1, Math.round(Number(event.target.value) || 1))) })}
          />
        </Row>
        <Row title="People who may get an offer by email in 24 hours" note="Campaigns and automations together. Only while Offers by email is on">
          <input
            type="number"
            min={1}
            max={5_000}
            aria-label="People who may get an offer by email in 24 hours"
            className={`${inputClass} !w-28`}
            value={emailOffers.aDay}
            onChange={(event) => change('emailOffers', { aDay: Math.min(5_000, Math.max(1, Math.round(Number(event.target.value) || 1))) })}
          />
        </Row>
      </Rows>
      <InWords>
        A company with one shop needs neither. {features.inbox ? 'The inbox is on.' : 'The inbox is off: switch it on under “Which features are on?”.'}
      </InWords>
    </>
  );
}
