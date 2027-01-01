/** A shop to choose from. */
export type ShopRef = { id: string; name: string };

/** What happens with a check-in that is not at the shop, or without a location. */
export type CheckInRule = 'FLAG' | 'REFUSE';
/** A shop with its rules for checking in, as `GET /hr-shops` sends it (the website's hooks/use-hr-setup). */
export type HrShop = ShopRef & {
  latitude: number | null;
  longitude: number | null;
  /** Metres. */
  radius: number;
  outside: CheckInRule;
  noLocation: CheckInRule;
  /** Null: no attendance in this shop. */
  attendanceFrom: string | null;
};

/** The value of a filter for people without a shop. */
export const NO_SHOP = 'none';
