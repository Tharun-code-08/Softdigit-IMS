/** The states by the short names that the server writes, from the website's lib/gst-states. */
export const STATES: Record<string, string> = {
  JK: 'Jammu and Kashmir',
  HP: 'Himachal Pradesh',
  PB: 'Punjab',
  CH: 'Chandigarh',
  UK: 'Uttarakhand',
  HR: 'Haryana',
  DL: 'Delhi',
  RJ: 'Rajasthan',
  UP: 'Uttar Pradesh',
  BR: 'Bihar',
  SK: 'Sikkim',
  AR: 'Arunachal Pradesh',
  NL: 'Nagaland',
  MN: 'Manipur',
  MZ: 'Mizoram',
  TR: 'Tripura',
  ML: 'Meghalaya',
  AS: 'Assam',
  WB: 'West Bengal',
  JH: 'Jharkhand',
  OD: 'Odisha',
  CG: 'Chhattisgarh',
  MP: 'Madhya Pradesh',
  GJ: 'Gujarat',
  DD: 'Daman and Diu',
  DN: 'Dadra and Nagar Haveli and Daman and Diu',
  MH: 'Maharashtra',
  AO: 'Andhra Pradesh (before division)',
  KA: 'Karnataka',
  GA: 'Goa',
  LD: 'Lakshadweep',
  KL: 'Kerala',
  TN: 'Tamil Nadu',
  PY: 'Puducherry',
  AN: 'Andaman and Nicobar Islands',
  TS: 'Telangana',
  AD: 'Andhra Pradesh',
  LA: 'Ladakh',
  OT: 'Other Territory',
};

/** Only to be read in old records, as on the website. */
const NO_LONGER: ReadonlySet<string> = new Set(['DD', 'AO']);
const NAMES = Object.entries(STATES).filter(([short]) => !NO_LONGER.has(short)).map(([, name]) => name).sort((one, other) => one.localeCompare(other));

/** The names to choose from. What an old record has in its own words stays a choice of its own, or it would be lost. */
export const stateChoices = (kept: string): { value: string; label: string }[] =>
  [...(kept.trim() === '' || NAMES.includes(kept) ? [] : [kept]), ...NAMES].map((name) => ({ value: name, label: name }));
