import type { RegionalFormat } from './format-money';

let current: RegionalFormat = { locale: 'en-IN', currency: 'INR', timeZone: 'Asia/Kolkata', dateStyle: 'medium' };

export function setRegionalFormat(next: Partial<RegionalFormat>) { current = { ...current, ...next }; }
export function getRegionalFormat(): RegionalFormat { return current; }
