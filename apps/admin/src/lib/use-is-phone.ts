import { useMedia } from './use-media';

/** True on a phone-width screen, where a wide table is better shown as cards. */
export const useIsPhone = () => useMedia('(max-width: 767px)');
