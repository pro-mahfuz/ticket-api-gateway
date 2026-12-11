import type { BookingReference, Passenger } from "../types/booking.types";
import type { ProviderOffer, SabreOfferContext } from "../types/offer.types";
import type { SearchRequest } from "../types/search.types";

export interface BookingContact {
  phone: string;
  email?: string;
}

export interface FlightProvider {
  readonly name: "SABRE";
  search(request: SearchRequest, signal?: AbortSignal): Promise<ProviderOffer[]>;
  revalidate(context: SabreOfferContext, signal?: AbortSignal): Promise<ProviderOffer>;
  book(context: SabreOfferContext, passengers: Passenger[], contact: BookingContact): Promise<BookingReference>;
  retrieve(booking: BookingReference): Promise<unknown>;
  cancel(booking: BookingReference): Promise<unknown>;
}
