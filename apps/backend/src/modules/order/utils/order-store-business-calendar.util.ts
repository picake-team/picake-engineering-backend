import {
  businessCalendarStateFromStoreRow,
  pickupFitsBusinessCalendarState,
  type StoreBusinessCalendarRow,
} from "@apps/backend/modules/store/utils/store-business-calendar.util";

export function isPickupAllowedForStore(pickupUtc: Date, store: StoreBusinessCalendarRow): boolean {
  return pickupFitsBusinessCalendarState(pickupUtc, businessCalendarStateFromStoreRow(store));
}
