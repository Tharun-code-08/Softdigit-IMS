import { STARTER_SETUP, type CrmSetup } from './crm-setup.schema';

/**
 * Filled-in setups for kinds of business (#1097). A released version is never edited: a change is a new version at
 * the end of the list, so that an update can tell what the shop changed from what the pack changed. Two packs give
 * different things different keys, so that one can take the place of the other.
 */
export type Pack = { key: string; name: string; versions: CrmSetup[] };

type Field = CrmSetup['fields'][number];
type Stage = CrmSetup['pipelines'][number]['stages'][number];

const field = (key: string, label: string, type: Field['type']): Field => ({ key, label, type, choices: [], active: true });
const stage = (key: string, name: string, chance: number, kind: Stage['kind'] = 'OPEN'): Stage => ({ key, name, kind, chance, active: true, needs: { value: false, expectedOn: false, products: false, quotation: false, approval: false } });
const reason = (key: string, name: string) => ({ key, name, active: true });
const selling = (...open: Stage[]): CrmSetup['pipelines'] => [{ key: 'sales', name: 'Sales', active: true, stages: [...open, stage('won', 'Won', 100, 'WON'), stage('lost', 'Lost', 0, 'LOST')] }];

const pack = (key: string, more: Partial<CrmSetup>): CrmSetup => ({
  ...STARTER_SETUP,
  ...more,
  pack: key,
  packVersion: 1,
  lostReasons: [...STARTER_SETUP.lostReasons, ...(more.lostReasons ?? [])],
  sources: [...STARTER_SETUP.sources, ...(more.sources ?? [])],
  questions: [...STARTER_SETUP.questions, ...(more.questions ?? [])],
});

export const PACKS: Pack[] = [
  { key: 'retail_starter', name: 'Starter', versions: [STARTER_SETUP] },
  {
    key: 'retail',
    name: 'Retail shop',
    versions: [
      pack('retail', {
        fields: [field('brand_wanted', 'Brand or model wanted', 'text'), field('delivery_needed', 'Home delivery needed', 'yes_no'), field('exchange', 'Exchange of an old item', 'yes_no')],
        pipelines: selling(stage('new', 'New', 10), stage('visit', 'Showroom visit', 30), stage('quoted', 'Quoted', 50)),
        lostReasons: [reason('out_of_stock', 'Item not in stock')],
      }),
    ],
  },
  {
    key: 'wholesale',
    name: 'Wholesale',
    versions: [
      pack('wholesale', {
        fields: [field('shop_type', 'Kind of shop they run', 'text'), field('monthly_volume', 'Quantity in a month', 'number'), field('credit_days', 'Credit days asked', 'number')],
        sources: [{ key: 'dealer', name: 'Through a dealer', active: true }],
        questions: [{ key: 'how_often', label: 'How often they buy', needed: false }],
        pipelines: selling(stage('new', 'New', 10), stage('sample', 'Sample sent', 30), stage('quoted', 'Quoted', 50), stage('terms', 'Rates and credit', 70)),
        lostReasons: [reason('credit_terms', 'Credit terms not agreed')],
      }),
    ],
  },
  {
    key: 'manufacturing',
    name: 'Manufacturing',
    versions: [
      pack('manufacturing', {
        fields: [field('drawing', 'Drawing or specification', 'file'), field('material', 'Material', 'text'), field('make_quantity', 'Quantity to make', 'number'), field('sample_needed', 'Sample needed', 'yes_no')],
        pipelines: selling(stage('new', 'New', 10), stage('specification', 'Specification agreed', 25), stage('sample_made', 'Sample made', 40), stage('quoted', 'Quoted', 60), stage('negotiation', 'Negotiation', 70)),
        lostReasons: [reason('capacity', 'Could not make it in time')],
      }),
    ],
  },
];

export const PACK_LIST = PACKS.map(({ key, name, versions }) => ({ key, name, version: versions.length }));

/** The setup a pack gave at a version. An unknown one counts as the starter. */
export function packAt(key: string, version: number): CrmSetup {
  const versions = PACKS.find((one) => one.key === key)?.versions;
  return versions?.[Math.min(version, versions.length) - 1] ?? STARTER_SETUP;
}
