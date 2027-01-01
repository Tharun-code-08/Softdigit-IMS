import type { Connector } from './connector';
import { INDIAMART } from './indiamart';
import { JUSTDIAL } from './justdial';
import { TRADEINDIA } from './tradeindia';

/** Every marketplace a shop can connect. The key of each is also a source in `crm-setup.schema.ts`. */
export const MARKETPLACES: readonly Connector[] = [INDIAMART, TRADEINDIA, JUSTDIAL];
export const marketplaceOf = (key: string | null | undefined): Connector | undefined => MARKETPLACES.find((one) => one.key === key);
