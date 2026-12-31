import { useMemo } from 'react';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { isSwitchedOff, parsePhoneOff, type PhoneSwitch } from '@/lib/phone-switches';
import { useAppGateStore } from '@/store/appGateStore';

/**
 * The sections switched off for this phone. Signed in, the workspace settings answer (asked every
 * minute, so a section switched on again comes back); before sign-in, or from a server that does not
 * say there, the public version check does.
 */
export function usePhoneOff(): PhoneSwitch[] {
  const signedIn = useMobileConfig({ passive: true }).data?.phoneOff;
  const everyone = useAppGateStore((s) => s.phoneOff);
  return useMemo(() => parsePhoneOff(signedIn ?? everyone), [signedIn, everyone]);
}

/** Whether one section is switched off, for screens and buttons. */
export function usePhoneSwitchedOff(section: PhoneSwitch): boolean {
  return isSwitchedOff(usePhoneOff(), section);
}
