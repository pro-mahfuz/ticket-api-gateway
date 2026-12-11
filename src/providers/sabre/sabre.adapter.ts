import type { AppConfig } from "../../config/providers";
import { AppError, ProviderError } from "../../core/errors";
import type { BookingContact, FlightProvider } from "../../core/interfaces/flight-provider.interface";
import type { BookingReference, Passenger } from "../../core/types/booking.types";
import type { ProviderOffer, SabreOfferContext } from "../../core/types/offer.types";
import type { SearchRequest } from "../../core/types/search.types";
import { SabreClient } from "./sabre.client";
import { SabreMapper } from "./sabre.mapper";

type Json = Record<string, any>;
const record = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};

export class SabreAdapter implements FlightProvider {
  readonly name = "SABRE" as const;

  constructor(
    private readonly config: AppConfig,
    private readonly client: SabreClient,
    private readonly mapper: SabreMapper,
  ) {}

  async search(request: SearchRequest, signal?: AbortSignal): Promise<ProviderOffer[]> {
    const payload = this.mapper.toSearchRequest(request);
    const response = await this.client.post<unknown>("/v5/offers/shop", payload, signal);
    return this.mapper.toUnifiedOffers(response, request);
  }

  async revalidate(context: SabreOfferContext, signal?: AbortSignal): Promise<ProviderOffer> {
    if (context.offerItemIds.length > 0) {
      const response = await this.client.post<unknown>(
        "/v1/offers/price",
        { query: [{ offerItemId: context.offerItemIds }] },
        signal,
      );
      return this.mapper.withPricedResponse(context, response);
    }

    if (!context.searchRequest) {
      throw new AppError("This GDS offer cannot be revalidated because its search context is missing", 409, "OFFER_CONTEXT_MISSING");
    }
    const payload = this.mapper.toSearchRequest(context.searchRequest, context.originalOffer);
    const response = await this.client.post<unknown>("/v5/offers/shop", payload, signal);
    const offers = this.mapper.toUnifiedOffers(response, context.searchRequest);
    const matching = offers.find((candidate) => this.sameFlights(candidate.offer.segments, context.originalOffer.segments));
    if (!matching) throw new AppError("The selected itinerary is no longer available", 409, "OFFER_UNAVAILABLE");
    return matching;
  }

  async book(
    context: SabreOfferContext,
    passengers: Passenger[],
    contact: BookingContact,
  ): Promise<BookingReference> {
    if (context.contentSource === "NDC") return this.bookNdc(context, passengers, contact);
    return this.bookGds(context, passengers, contact);
  }

  async retrieve(booking: BookingReference): Promise<unknown> {
    return this.client.post("/v1/trip/orders/getBooking", {
      confirmationId: booking.providerBookingId,
    });
  }

  async cancel(booking: BookingReference): Promise<unknown> {
    return this.client.post("/v1/trip/orders/cancelBooking", {
      confirmationId: booking.providerBookingId,
      cancelAll: true,
      retrieveBooking: true,
      bookingSource: booking.contentSource === "NDC" ? "SABRE_ORDER" : "SABRE",
    });
  }

  private async bookNdc(
    context: SabreOfferContext,
    passengers: Passenger[],
    contact: BookingContact,
  ): Promise<BookingReference> {
    if (!context.sabreOfferId || context.offerItemIds.length === 0) {
      throw new AppError("The NDC offer must be priced before booking", 409, "OFFER_NOT_PRICED");
    }

    const payload = {
      transactionOptions: {
        requestType: "STATEFUL",
        commitTransaction: true,
        movePassengerDetails: true,
        intialIgnore: true,
      },
      createOrders: [{
        offerId: context.sabreOfferId,
        selectedOfferItems: context.offerItemIds.map((id) => ({ id })),
      }],
      contactInfos: [{
        id: "CI-1",
        phones: [{ number: contact.phone }],
        ...(contact.email ? { emailAddresses: [{ address: contact.email }] } : {}),
      }],
      passengers: passengers.map((passenger, index) => this.toNdcPassenger(passenger, index)),
    };

    const response = record(await this.client.post("/v1/orders/create", payload));
    const order = record(response.order);
    const orderId = String(order.id ?? response.id ?? "");
    const pnr = String(order.pnrLocator ?? response.pnrLocator ?? "");
    if (!orderId && !pnr) throw new ProviderError("Sabre did not return a booking reference", 502, response);
    return {
      provider: "SABRE",
      contentSource: "NDC",
      orderId: orderId || undefined,
      pnr: pnr || undefined,
      providerBookingId: orderId || pnr,
    };
  }

  private async bookGds(
    context: SabreOfferContext,
    passengers: Passenger[],
    contact: BookingContact,
  ): Promise<BookingReference> {
    const segments = context.originalOffer.segments;
    if (segments.some((segment) => !segment.bookingClass)) {
      throw new AppError("A booking class is required for every GDS segment", 409, "BOOKING_CLASS_MISSING");
    }

    const payload = {
      CreatePassengerNameRecordRQ: {
        version: "2.5.0",
        haltOnAirPriceError: true,
        TravelItineraryAddInfo: {
          AgencyInfo: { Ticketing: { TicketType: "7TAW" } },
          CustomerInfo: {
            ContactNumbers: { ContactNumber: [{ NameNumber: "1.1", Phone: contact.phone, PhoneUseType: "H" }] },
            ...(contact.email ? { Email: [{ Address: contact.email, NameNumber: "1.1" }] } : {}),
            PersonName: passengers.map((passenger, index) => ({
              NameNumber: `${index + 1}.1`,
              PassengerType: passenger.typeCode,
              GivenName: passenger.title ? `${passenger.givenName} ${passenger.title}` : passenger.givenName,
              Surname: passenger.surname,
              ...(passenger.typeCode === "INF" ? { Infant: true } : {}),
            })),
          },
        },
        AirBook: {
          HaltOnStatus: [{ Code: "HL" }, { Code: "KK" }, { Code: "LL" }, { Code: "NN" }, { Code: "NO" }, { Code: "UC" }, { Code: "US" }],
          OriginDestinationInformation: {
            FlightSegment: segments.map((segment) => ({
              ArrivalDateTime: segment.arrival,
              DepartureDateTime: segment.departure,
              FlightNumber: segment.flightNumber,
              NumberInParty: String(passengers.filter((passenger) => passenger.typeCode !== "INF").length),
              ResBookDesigCode: segment.bookingClass,
              Status: "NN",
              DestinationLocation: { LocationCode: segment.destination },
              MarketingAirline: { Code: segment.marketingAirline, FlightNumber: segment.flightNumber },
              OriginLocation: { LocationCode: segment.origin },
            })),
          },
        },
        AirPrice: [{
          PriceRequestInformation: {
            Retain: true,
            OptionalQualifiers: {
              FOP_Qualifiers: { BasicFOP: { Type: "CA" } },
              PricingQualifiers: { PassengerType: this.passengerCounts(passengers) },
            },
          },
        }],
        PostProcessing: {
          EndTransaction: { Source: { ReceivedFrom: "TICKET API GATEWAY" } },
          RedisplayReservation: { waitInterval: 100 },
        },
      },
    };

    const response = record(await this.client.post("/v2.5.0/passenger/records", payload));
    const result = record(response.CreatePassengerNameRecordRS ?? response);
    const pnr = String(record(result.ItineraryRef).ID ?? record(record(result.AirBook).OriginDestinationOption).ItineraryRef?.ID ?? "");
    if (!pnr) throw new ProviderError("Sabre did not return a PNR locator", 502, response);
    return { provider: "SABRE", contentSource: context.contentSource, pnr, providerBookingId: pnr };
  }

  private toNdcPassenger(passenger: Passenger, index: number): Json {
    return {
      id: `Passenger${index + 1}`,
      typeCode: passenger.typeCode,
      contactInfoRefId: "CI-1",
      givenName: passenger.givenName,
      surname: passenger.surname,
      ...(passenger.title ? { titleName: passenger.title } : {}),
      ...(passenger.birthdate ? { birthdate: passenger.birthdate } : {}),
      ...(passenger.genderCode ? { genderCode: passenger.genderCode } : {}),
      ...(passenger.loyaltyProgram ? {
        loyaltyProgramAccounts: [{
          id: `LY-${index + 1}`,
          accountNumber: passenger.loyaltyProgram.accountNumber,
          carrier: { carrierCode: passenger.loyaltyProgram.carrierCode },
        }],
      } : {}),
      ...(passenger.identityDocument ? {
        identityDocuments: [{ id: `ID-${index + 1}`, ...passenger.identityDocument }],
      } : {}),
    };
  }

  private passengerCounts(passengers: Passenger[]): Json[] {
    return ["ADT", "CNN", "INF"].map((code) => ({
      Code: code,
      Quantity: String(passengers.filter((passenger) => passenger.typeCode === code).length),
    })).filter((item) => item.Quantity !== "0");
  }

  private sameFlights(left: SabreOfferContext["originalOffer"]["segments"], right: SabreOfferContext["originalOffer"]["segments"]): boolean {
    return left.length === right.length && left.every((segment, index) => {
      const candidate = right[index];
      return candidate !== undefined
        && segment.marketingAirline === candidate.marketingAirline
        && segment.flightNumber === candidate.flightNumber
        && segment.origin === candidate.origin
        && segment.destination === candidate.destination;
    });
  }
}
