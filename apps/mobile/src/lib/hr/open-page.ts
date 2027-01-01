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

/** In this app where it has the page of that address, else on the website. */
function go(way: 'push' | 'replace' | 'dismissTo', to: string): void {
  const route = hrRouteFor(to);
  if (route) router[way](route as Href);
  else openHrWebsite(to);
}
/** Opens an HR address of the website over the page in front. */
export const openHrAddress = (to: string): void => go('push', to);
/** In the place of the page in front, such as for a tab beside it: going back leads out of both. */
export const replaceHrAddress = (to: string): void => go('replace', to);
/** Back to that page where it stands below the one in front, else in its place: for a page that is over, to which nobody should come back. */
export const returnToHrAddress = (to: string): void => go('dismissTo', to);
