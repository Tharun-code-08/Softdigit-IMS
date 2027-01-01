import { Linking } from 'react-native';
import { router, type Href } from 'expo-router';
import { getWebOrigin } from '@/api/client';
import { hrRouteFor, isHrLink } from '@/lib/hr/hr-links';

/** Opens an HR page of the website in the browser of the phone. Some addresses come from the server, so any other opens HR itself. */
export function openHrWebsite(to: string): void {
  void Linking.openURL(`${getWebOrigin()}${isHrLink(to) ? to.trim() : '/hr'}`).catch(() => undefined);
}

/** Opens a page of the website beside HR that this app does not have, such as the roles of the company. Never with an address from the server. */
export function openWebsitePage(path: '/settings?tab=roles'): void {
  void Linking.openURL(`${getWebOrigin()}${path}`).catch(() => undefined);
}

/** Opens an HR address of the website: in this app where it has that page, else on the website. */
export function openHrAddress(to: string): void {
  const route = hrRouteFor(to);
  if (route) router.push(route as Href);
  else openHrWebsite(to);
}
