export type ContentSource = "GDS" | "NDC" | "LCC";

export interface Money {
  amount: string;
  currency: string;
}

export interface FlightSegment {
  marketingAirline: string;
  operatingAirline: string;
  flightNumber: string;
  origin: string;
  destination: string;
  departure: string;
  arrival: string;
  cabin: string;
  bookingClass?: string;
  equipment?: string;
  durationMinutes?: number;
}

export interface FlightOffer {
  id: string;
  provider: "SABRE";
  contentSource: ContentSource;
  validatingAirline?: string;
  segments: FlightSegment[];
  price: {
    baseFare?: Money;
    tax?: Money;
    total: Money;
  };
  baggage: unknown[];
  fareRules: unknown[];
  expiresAt?: string;
}

export interface SabreOfferContext {
  contentSource: ContentSource;
  sabreOfferId?: string;
  offerItemIds: string[];
  originalOffer: FlightOffer;
  rawPricingInformation: unknown;
  searchRequest?: import("./search.types").SearchRequest;
}

export interface ProviderOffer {
  offer: FlightOffer;
  providerContext: SabreOfferContext;
}

export interface CachedOffer {
  agentId: string;
  searchId: string;
  offer: FlightOffer;
  context: SabreOfferContext;
}
