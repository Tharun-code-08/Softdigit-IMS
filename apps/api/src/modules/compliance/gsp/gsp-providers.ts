import { BadRequestException, Injectable } from '@nestjs/common';
import { AdaequareProvider } from './adaequare.provider';
import type { EwayAbility, GstPortalProvider } from './gst-portal.provider';
import { MastersIndiaProvider } from './masters-india.provider';
import { MockGstPortalProvider } from './mock-gst-portal.provider';

export type GspProviderInfo = { name: string; label: string; testOnly: boolean };

/** The mock provider issues test IRNs, so production offers it only when GSP_ALLOW_MOCK is set. */
export function mockProviderAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.GSP_ALLOW_MOCK?.trim().toLowerCase();
  return env.NODE_ENV !== 'production' || flag === '1' || flag === 'true' || flag === 'yes';
}

/**
 * The GST portal providers (GSPs) a company can choose: the mock one (test IRNs) and the licensed GSPs Adaequare (offered
 * once SoftDigit's app ID and secret are set) and Masters India. Another GSP's adapter joins them here.
 */
@Injectable()
export class GspProviderRegistry {
  private readonly providers: ReadonlyMap<string, { provider: GstPortalProvider; info: GspProviderInfo; offered: () => boolean }>;

  constructor(mock: MockGstPortalProvider, mastersIndia: MastersIndiaProvider, adaequare: AdaequareProvider) {
    this.providers = new Map([
      [mock.name, { provider: mock, info: { name: mock.name, label: 'Mock portal (test IRNs, not valid for GST)', testOnly: true }, offered: () => mockProviderAllowed() }],
      [adaequare.name, { provider: adaequare, info: { name: adaequare.name, label: 'Adaequare', testOnly: false }, offered: () => adaequare.configured() }],
      [mastersIndia.name, { provider: mastersIndia, info: { name: mastersIndia.name, label: 'Masters India', testOnly: false }, offered: () => true }],
    ]);
  }

  available(): GspProviderInfo[] {
    return [...this.providers.values()].filter((p) => p.offered()).map((p) => p.info);
  }

  isTestOnly(name: string | null | undefined): boolean {
    return Boolean(name && this.providers.get(name)?.info.testOnly);
  }

  ewayAbilities(name: string | null | undefined): EwayAbility[] {
    return [...((name ? this.providers.get(name)?.provider.ewayAbilities : undefined) ?? [])];
  }

  /** The provider by its key; refused when it is not offered here. */
  get(name: string | null | undefined): GstPortalProvider {
    const entry = name ? this.providers.get(name) : undefined;
    if (!entry || !entry.offered()) throw new BadRequestException(name ? `The GST portal provider ${name} is not available` : 'No GST portal provider is set for this GSTIN');
    return entry.provider;
  }
}
