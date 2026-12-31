import { STARTER_SETUP, crmSetupSchema, lostKeys, type CrmSetup } from './crm-setup.schema';
import { mergePack } from './pack-merge';
import { PACKS, packAt } from './packs';

const apply = (current: CrmSetup, key: string) => mergePack(current, packAt(current.pack, current.packVersion), packAt(key, 99));
// Not structuredClone: under Jest its objects have other prototypes, and count as different.
const copy = (setup: CrmSetup): CrmSetup => JSON.parse(JSON.stringify(setup)) as CrmSetup;
const find = <T extends { key: string }>(list: T[], key: string) => list.find((one) => one.key === key);
const names = (setup: CrmSetup) => setup.pipelines[0]!.stages.filter((one) => one.active).map((one) => one.name);

describe('packs', () => {
  it.each(PACKS.flatMap((one) => one.versions.map((version, i) => [one.key, i + 1, version] as const)))('%s version %d is a setup that can be published', (_key, _version, setup) => {
    expect(crmSetupSchema.safeParse(setup).error?.issues).toBeUndefined();
  });

  it('gives a new shop the pack as it is written, with nothing lost', () => {
    for (const one of PACKS) {
      const { document, kept } = apply(STARTER_SETUP, one.key);
      expect(kept).toEqual([]);
      expect(crmSetupSchema.safeParse(document).success).toBe(true);
      expect(lostKeys(STARTER_SETUP, document)).toEqual([]);
      expect(document.pack).toBe(one.key);
      expect(names(document)).toEqual(names(packAt(one.key, 99)));
    }
    // A stage the pack does not use is switched off, not removed.
    expect(find(apply(STARTER_SETUP, 'retail').document.pipelines[0]!.stages, 'negotiation')).toMatchObject({ active: false });
  });

  it('changes nothing the second time', () => {
    const once = apply(STARTER_SETUP, 'wholesale').document;
    expect(apply(once, 'wholesale').document).toEqual(once);
  });

  it('gives the last pack whole, whichever were tried before it', () => {
    const fieldsOn = (setup: CrmSetup) => setup.fields.filter((one) => one.active).map((one) => one.key).sort();
    for (const first of PACKS) for (const second of PACKS) for (const last of PACKS) {
      const tried = apply(apply(STARTER_SETUP, first.key).document, second.key).document;
      const { document, kept } = apply(tried, last.key);
      expect({ order: [first.key, second.key, last.key], kept, stages: names(document), fields: fieldsOn(document) }).toEqual({ order: [first.key, second.key, last.key], kept: [], stages: names(packAt(last.key, 99)), fields: fieldsOn(packAt(last.key, 99)) });
    }
  });

  it('puts its stages back in their place after the setup was taken back', () => {
    const used = apply(STARTER_SETUP, 'manufacturing').document.pipelines[0]!.stages;
    const taken = copy(STARTER_SETUP);
    const { stages } = taken.pipelines[0]!;
    // As going back leaves them: what came later at the end, switched off.
    stages.push(...used.filter((one) => !stages.some((had) => had.key === one.key)).map((one) => ({ ...one, active: false })));
    expect(names(apply(taken, 'manufacturing').document)).toEqual(names(packAt('manufacturing', 99)));
  });

  it('keeps what the shop changed, and says so', () => {
    const mine = copy(apply(STARTER_SETUP, 'retail').document);
    find(mine.fields, 'brand_wanted')!.label = 'Which company';
    find(mine.fields, 'delivery_needed')!.active = false;
    mine.fields.push({ key: 'shop_type', label: 'Shop or stall', type: 'yes_no', choices: [], active: true });
    find(mine.pipelines[0]!.stages, 'quoted')!.name = 'Price given';
    mine.features = { ...mine.features, deals: true };
    mine.ai = { ...mine.ai, firstTemplate: '00000000-0000-4000-8000-000000000001' };

    const { document, kept } = apply(mine, 'wholesale');
    expect(find(document.fields, 'brand_wanted')).toMatchObject({ label: 'Which company', active: true });
    expect(find(document.fields, 'delivery_needed')).toMatchObject({ active: false });
    // Left as the pack gave it, and not part of the new one: switched off.
    expect(find(document.fields, 'exchange')).toMatchObject({ active: false });
    // The shop's own field keeps its name although the pack has one under the same key.
    expect(find(document.fields, 'shop_type')).toMatchObject({ label: 'Shop or stall', type: 'yes_no' });
    expect(find(document.fields, 'credit_days')).toMatchObject({ active: true });
    expect(find(document.pipelines[0]!.stages, 'quoted')).toMatchObject({ name: 'Price given' });
    expect(document.features.deals).toBe(true);
    expect(document.ai.firstTemplate).toBe(mine.ai.firstTemplate);
    expect(kept).toEqual(expect.arrayContaining(['Field: Shop or stall', 'Sales stage: Price given']));
    expect(crmSetupSchema.safeParse(document).success).toBe(true);
    expect(lostKeys(mine, document)).toEqual([]);
  });

  it('brings a newer version only where the shop left the older one', () => {
    const one = packAt('retail', 1);
    const two = copy(one);
    two.packVersion = 2;
    find(two.fields, 'brand_wanted')!.label = 'Brand';
    find(two.fields, 'exchange')!.label = 'Exchange';
    two.fields = two.fields.filter((each) => each.key !== 'delivery_needed');
    two.fields.push({ key: 'warranty', label: 'Warranty asked', type: 'yes_no', choices: [], active: true });
    two.pipelines[0]!.stages.splice(2, 0, { ...two.pipelines[0]!.stages[1]!, key: 'demo', name: 'Demonstration' });
    two.conversion = { ...two.conversion, startQuotation: true };
    const mine = copy(one);
    find(mine.fields, 'exchange')!.label = 'Old item taken back';

    const { document } = mergePack(mine, one, two);
    expect(document.packVersion).toBe(2);
    expect(document.fields.map((each) => [each.key, each.label, each.active])).toEqual([
      ['brand_wanted', 'Brand', true],
      ['delivery_needed', 'Home delivery needed', false],
      ['exchange', 'Old item taken back', true],
      ['warranty', 'Warranty asked', true],
    ]);
    expect(names(document)).toEqual(['New', 'Showroom visit', 'Demonstration', 'Quoted', 'Won', 'Lost']);
    expect(document.conversion.startQuotation).toBe(true);
  });

  it('keeps the order the shop arranged, and puts nothing new after won and lost', () => {
    const mine = copy(STARTER_SETUP);
    const { stages } = mine.pipelines[0]!;
    [stages[1], stages[2]] = [stages[2]!, stages[1]!];
    const after = apply(mine, 'manufacturing').document.pipelines[0]!.stages;
    expect(after.findIndex((one) => one.key === 'negotiation')).toBeLessThan(after.findIndex((one) => one.key === 'quoted'));
    const kinds = after.map((one) => one.kind);
    expect(kinds).toEqual([...kinds].sort((a, b) => ['OPEN', 'WON', 'LOST'].indexOf(a) - ['OPEN', 'WON', 'LOST'].indexOf(b)));
  });
});
