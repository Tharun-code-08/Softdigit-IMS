import { useRef, useState } from 'react';
import { useSaveShopRules, type HrShop } from '@/hooks/use-hr-setup';
import { showActionSuccess } from '@/lib/action-feedback';
import { unfinishedInputs } from '../employees/typed-inputs';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Drawer } from '../ui/dialogs';
import { ChoiceCards, TextField } from '../ui/fields';
import { NO_PROBLEM, saveProblem } from './save-problem';
import { coordinateText, formOf, rulesOf, shopRulesProblems, TEXT_FIELDS, type ShopRulesForm } from './shop-rules-form';
import { useMyLocation } from './use-my-location';

export function ShopRulesDrawer({ shop, onClose }: { shop: HrShop; onClose: () => void }) {
  const save = useSaveShopRules();
  const [form, setForm] = useState(() => formOf(shop));
  const [problem, setProblem] = useState(NO_PROBLEM);
  const dates = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<ShopRulesForm>) => setForm((now) => ({ ...now, ...patch }));
  const location = useMyLocation((latitude, longitude) => set({ latitude: coordinateText(latitude), longitude: coordinateText(longitude) }));

  async function submit() {
    const fields = { ...shopRulesProblems(form), ...unfinishedInputs(dates.current) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ id: shop.id, rules: rulesOf(form) });
      showActionSuccess({ message: 'Rules saved' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, TEXT_FIELDS));
    }
  }

  const text = (key: (typeof TEXT_FIELDS)[number]) => ({ value: form[key], onChange: (value: string) => set({ [key]: value }), error: problem.fields[key] });
  // Somebody who types a number does not want the one that is still being looked up.
  const coordinate = (key: 'latitude' | 'longitude') => ({ ...text(key), onChange: (value: string) => { location.forget(); set({ [key]: value }); } });
  return (
    <Drawer
      title={shop.name}
      subtitle="Check-in rules"
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" disabled={location.finding} busy={save.isPending && 'Saving'}>Save rules</Button></>}
    >
      <h3 className="hr-headline">Where the shop is</h3>
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Latitude" inputMode="decimal" autoComplete="off" {...coordinate('latitude')} />
        <TextField label="Longitude" inputMode="decimal" autoComplete="off" {...coordinate('longitude')} />
      </div>
      {location.mayAsk && (
        <div className="flex flex-wrap items-center gap-3">
          <Button look="secondary" size="small" busy={location.finding && 'Finding the location'} onClick={location.find}>Use my location</Button>
          <p className="hr-foot text-hr-muted">Press it while you are in the shop.</p>
        </div>
      )}
      {location.note && <Banner {...location.note} />}
      <TextField label="Radius" inputMode="numeric" autoComplete="off" helper="Metres. Phone location can be off by 10 to 30 m, so a small radius flags honest staff." {...text('radius')} />
      <ChoiceCards
        legend="When someone checks in outside the radius"
        value={form.outside}
        onChange={(outside) => set({ outside })}
        choices={[
          { value: 'FLAG', title: 'Allow and flag', body: 'The check-in counts. The manager sees an “outside the shop” flag.' },
          { value: 'REFUSE', title: 'Refuse', body: 'The check-in is not accepted. The person is told to try again at the shop.' },
        ]}
      />
      <ChoiceCards
        legend="When the phone cannot read a location"
        value={form.noLocation}
        onChange={(noLocation) => set({ noLocation })}
        choices={[
          { value: 'FLAG', title: 'Allow and flag', body: 'The check-in counts, with the reason: location denied, switched off, or timed out.' },
          { value: 'REFUSE', title: 'Refuse', body: 'The check-in is not accepted.' },
        ]}
      />
      <div ref={dates}>
        <TextField label="First day of attendance" name="attendanceFrom" type="date" helper="Leave it empty while this shop has no attendance." {...text('attendanceFrom')} />
      </div>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Drawer>
  );
}
