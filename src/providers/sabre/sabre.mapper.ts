import { randomUUID } from "node:crypto";
import type { AppConfig } from "../../config/providers";
import type {
  ContentSource,
  FlightOffer,
  FlightSegment,
  Money,
  ProviderOffer,
  SabreOfferContext,
} from "../../core/types/offer.types";
import type { SearchRequest } from "../../core/types/search.types";

type Json = Record<string, any>;

const array = <T>(value: T | T[] | undefined | null): T[] => value == null ? [] : Array.isArray(value) ? value : [value];
const record = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const text = (value: unknown, fallback = ""): string => value == null ? fallback : String(value);
const amount = (value: unknown): string => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(text(value, "0"));
  return Number.isFinite(parsed) ? parsed.toFixed(2) : "0.00";
};

const cabinNames: Record<string, string> = {
  Y: "ECONOMY",
  S: "PREMIUM_ECONOMY",
  W: "PREMIUM_ECONOMY",
  C: "BUSINESS",
  J: "BUSINESS",
  F: "FIRST",
  P: "FIRST",
};

function source(value: unknown): ContentSource {
  const normalized = text(value).toUpperCase();
  if (normalized === "NDC") return "NDC";
  if (normalized === "LCC") return "LCC";
  return "GDS";
}

function isoDateTime(date: string, time: unknown, adjustment = 0): string {
  const raw = text(time);
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw;
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + Number(adjustment || 0));
  const day = base.toISOString().slice(0, 10);
  return `${day}T${raw || "00:00:00"}`;
}

function money(value: unknown, currency: unknown): Money {
  return { amount: amount(value), currency: text(currency, "USD") };
}

export class SabreMapper {
  constructor(private readonly config: AppConfig) {}

  toSearchRequest(request: SearchRequest, fixedOffer?: FlightOffer): Json {
    const passengerTypes = [
      { Code: "ADT", Quantity: request.passengers.adults },
      { Code: "CNN", Quantity: request.passengers.children },
      { Code: "INF", Quantity: request.passengers.infants },
    ].filter((item) => item.Quantity > 0);
    const cabin = { ECONOMY: "Y", PREMIUM_ECONOMY: "S", BUSINESS: "C", FIRST: "F" }[request.cabinClass];

    const originDestinations = request.slices.map((slice, index) => {
      const matching = fixedOffer ? this.segmentsForSlice(fixedOffer.segments, slice.origin, slice.destination) : [];
      return {
        RPH: String(index + 1),
        ...(matching.length ? { Fixed: true } : {}),
        DepartureDateTime: `${slice.departureDate}T00:00:00`,
        OriginLocation: { LocationCode: slice.origin },
        DestinationLocation: { LocationCode: slice.destination },
        TPA_Extensions: {
          ...(request.directOnly ? { ConnectionTime: { Max: 0 } } : {}),
          ...(matching.length ? {
            Flight: matching.map((segment) => ({
              DepartureDateTime: segment.departure,
              ArrivalDateTime: segment.arrival,
              Number: segment.flightNumber,
              Type: "A",
              OriginLocation: { LocationCode: segment.origin },
              DestinationLocation: { LocationCode: segment.destination },
              Airline: { Marketing: segment.marketingAirline, Operating: segment.operatingAirline },
              ...(segment.bookingClass ? { Fare: { ClassOfService: segment.bookingClass } } : {}),
            })),
          } : {}),
        },
      };
    });

    const sourceDetails = this.config.sabre.pcc ? {
      POS: {
        Source: [{
          PseudoCityCode: this.config.sabre.pcc,
          RequestorID: {
            Type: "1",
            ID: this.config.sabre.requestorId,
            CompanyName: { Code: this.config.sabre.companyCode },
          },
        }],
      },
    } : {};

    return {
      OTA_AirLowFareSearchRQ: {
        Version: "5",
        Target: "Production",
        MaxResponses: String(request.maxResults ?? this.config.sabre.maxResults),
        ...sourceDetails,
        OriginDestinationInformation: originDestinations,
        TravelPreferences: {
          ...(request.directOnly ? { MaxStopsQuantity: 0 } : {}),
          CabinPref: [{ Cabin: cabin, PreferLevel: "Preferred" }],
          TPA_Extensions: {
            NumTrips: { Number: request.maxResults ?? this.config.sabre.maxResults },
            DataSources: { NDC: "Enable", ATPCO: "Enable", LCC: "Enable" },
            PreferNDCSourceOnTie: { Value: true },
          },
        },
        TravelerInfoSummary: {
          SeatsRequested: [request.passengers.adults + request.passengers.children],
          AirTravelerAvail: [{ PassengerTypeQuantity: passengerTypes }],
          PriceRequestInformation: { CurrencyCode: request.currency },
        },
        TPA_Extensions: {
          IntelliSellTransaction: { RequestType: { Name: `${request.maxResults ?? this.config.sabre.maxResults}ITINS` } },
        },
      },
    };
  }

  toUnifiedOffers(payload: unknown, request: SearchRequest): ProviderOffer[] {
    const root = record(payload);
    const gir = record(root.groupedItineraryResponse ?? root.GroupedItineraryResponse);
    if (Object.keys(gir).length) return this.fromGroupedResponse(gir, request);
    const ota = record(root.OTA_AirLowFareSearchRS ?? root);
    return this.fromOtaResponse(ota, request);
  }

  withPricedResponse(context: SabreOfferContext, payload: unknown): ProviderOffer {
    const root = record(payload);
    const offers = array<Json>(record(root.response).offers ?? root.offers);
    const priced = record(offers[0]);
    if (!Object.keys(priced).length) {
      throw new Error("Sabre price response did not contain an offer");
    }
    const items = array<Json>(priced.offerItems);
    const itemIds = items.map((item) => text(item.id)).filter(Boolean);
    const firstPrice = record(items[0]?.price ?? priced.price);
    const total = record(firstPrice.totalAmount ?? priced.totalPrice);
    const base = record(firstPrice.baseAmount);
    const tax = record(record(firstPrice.taxes).total);
    const ttl = Number(priced.ttl) || this.config.offerTtlSeconds;
    const expiresAt = text(priced.offerExpirationDateTime) || new Date(Date.now() + ttl * 1000).toISOString();
    const original = context.originalOffer;
    const currency = text(total.curCode ?? total.currencyCode, original.price.total.currency);
    const offer: FlightOffer = {
      ...original,
      price: {
        total: money(total.amount ?? original.price.total.amount, currency),
        baseFare: money(base.amount ?? original.price.baseFare?.amount ?? 0, base.curCode ?? currency),
        tax: money(tax.amount ?? original.price.tax?.amount ?? 0, tax.curCode ?? currency),
      },
      baggage: items.flatMap((item) => array(record(item).passengers).flatMap((p) => array(record(p).baggage))),
      expiresAt,
    };
    return {
      offer,
      providerContext: {
        ...context,
        sabreOfferId: text(priced.id),
        offerItemIds: itemIds.length ? itemIds : context.offerItemIds,
        originalOffer: offer,
        rawPricingInformation: priced,
      },
    };
  }

  private fromGroupedResponse(gir: Json, request: SearchRequest): ProviderOffer[] {
    const schedules = new Map(array<Json>(gir.scheduleDescs).map((item) => [String(item.id), item]));
    const legs = new Map(array<Json>(gir.legDescs).map((item) => [String(item.id), item]));
    const baggage = new Map(array<Json>(gir.baggageAllowanceDescs).map((item) => [String(item.id), item]));
    const results: ProviderOffer[] = [];

    for (const group of array<Json>(gir.itineraryGroups)) {
      const groupDates = array<Json>(record(group.groupDescription).legDescriptions);
      for (const itinerary of array<Json>(group.itineraries)) {
        const itineraryLegs = array<Json>(itinerary.legs);
        const scheduleGroups = itineraryLegs.map((legRef, legIndex) => {
          const leg = legs.get(String(legRef.ref));
          const date = text(groupDates[legIndex]?.departureDate, request.slices[legIndex]?.departureDate);
          return array<Json>(leg?.schedules).map((scheduleRef) => ({
            schedule: schedules.get(String(scheduleRef.ref)) ?? {},
            date,
          }));
        });

        for (const pricing of array<Json>(itinerary.pricingInformation)) {
          const fare = record(pricing.fare);
          const offerData = record(pricing.offer);
          const passengerInfos = array<Json>(fare.passengerInfoList).map((item) => record(item.passengerInfo));
          const bookingDetails = passengerInfos.flatMap((p) => array<Json>(p.fareComponents))
            .flatMap((component) => array<Json>(component.segments).map((segment) => record(segment.segment)));
          let bookingIndex = 0;
          const segments = scheduleGroups.flatMap((items) => items.map(({ schedule, date }) => {
            const booking = bookingDetails[bookingIndex++] ?? {};
            return this.mapSchedule(schedule, date, booking);
          }));
          const totalFare = record(fare.totalFare);
          const currency = text(totalFare.currency, request.currency);
          const ttl = Number(offerData.timeToLive) || this.config.offerTtlSeconds;
          const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
          const contentSource = source(offerData.source ?? pricing.pricingSubsource);
          const baggageItems = passengerInfos.flatMap((p) => array<Json>(p.baggageInformation).map((info) => ({
            ...info,
            allowance: baggage.get(String(record(info.allowance).ref)) ?? record(info.allowance),
          })));
          const flightOffer: FlightOffer = {
            id: randomUUID(),
            provider: "SABRE",
            contentSource,
            validatingAirline: text(fare.validatingCarrierCode) || undefined,
            segments,
            price: {
              total: money(totalFare.totalPrice, currency),
              baseFare: money(totalFare.baseFareAmount ?? totalFare.equivalentAmount, totalFare.baseFareCurrency ?? currency),
              tax: money(totalFare.totalTaxAmount, currency),
            },
            baggage: baggageItems,
            fareRules: passengerInfos.flatMap((p) => array(p.fareComponents)),
            expiresAt,
          };
          const offerItemIds = passengerInfos.map((p) => text(p.offerItemId)).filter(Boolean);
          results.push({
            offer: flightOffer,
            providerContext: {
              contentSource,
              sabreOfferId: text(offerData.offerId) || undefined,
              offerItemIds,
              originalOffer: flightOffer,
              rawPricingInformation: pricing,
              searchRequest: request,
            },
          });
        }
      }
    }
    return results;
  }

  private mapSchedule(schedule: Json, date: string, booking: Json): FlightSegment {
    const departure = record(schedule.departure);
    const arrival = record(schedule.arrival);
    const carrier = record(schedule.carrier);
    const operating = record(carrier.operating);
    const cabinCode = text(booking.cabinCode, "Y");
    return {
      marketingAirline: text(carrier.marketing),
      operatingAirline: text(operating.code ?? carrier.operating, text(carrier.marketing)),
      flightNumber: text(carrier.marketingFlightNumber),
      origin: text(departure.airport),
      destination: text(arrival.airport),
      departure: isoDateTime(date, departure.time, departure.dateAdjustment),
      arrival: isoDateTime(date, arrival.time, arrival.dateAdjustment),
      cabin: cabinNames[cabinCode] ?? cabinCode,
      bookingClass: text(booking.bookingCode) || undefined,
      equipment: text(record(carrier.equipment).code) || undefined,
      durationMinutes: Number(schedule.elapsedTime) || undefined,
    };
  }

  private fromOtaResponse(ota: Json, request: SearchRequest): ProviderOffer[] {
    const priced = array<Json>(record(ota.PricedItineraries).PricedItinerary);
    return priced.map((item) => {
      const segments = array<Json>(record(record(item.AirItinerary).OriginDestinationOptions).OriginDestinationOption)
        .flatMap((option) => array<Json>(option.FlightSegment))
        .map((segment) => {
          const marketing = record(segment.MarketingAirline);
          const operating = record(segment.OperatingAirline);
          const cabinCode = text(record(record(segment.TPA_Extensions).Cabin).Cabin, "Y");
          return {
            marketingAirline: text(marketing.Code),
            operatingAirline: text(operating.Code, text(marketing.Code)),
            flightNumber: text(segment.FlightNumber),
            origin: text(record(segment.DepartureAirport).LocationCode),
            destination: text(record(segment.ArrivalAirport).LocationCode),
            departure: text(segment.DepartureDateTime),
            arrival: text(segment.ArrivalDateTime),
            cabin: cabinNames[cabinCode] ?? cabinCode,
            bookingClass: text(segment.ResBookDesigCode) || undefined,
            equipment: text(record(segment.Equipment).AirEquipType) || undefined,
            durationMinutes: Number(segment.ElapsedTime) || undefined,
          } satisfies FlightSegment;
        });
      const pricing = record(array<Json>(item.AirItineraryPricingInfo)[0] ?? item.AirItineraryPricingInfo);
      const total = record(pricing.ItinTotalFare);
      const totalFare = record(total.TotalFare);
      const baseFare = record(total.EquivFare ?? total.BaseFare);
      const tax = record(array<Json>(record(total.Taxes).Tax).find((t) => t.TaxCode === "TOTALTAX") ?? {});
      const contentSource = source(pricing.PricingSubSource);
      const flightOffer: FlightOffer = {
        id: randomUUID(),
        provider: "SABRE",
        contentSource,
        validatingAirline: text(record(pricing.TPA_Extensions).ValidatingCarrier?.Code) || undefined,
        segments,
        price: {
          total: money(totalFare.Amount, totalFare.CurrencyCode ?? request.currency),
          baseFare: money(baseFare.Amount, baseFare.CurrencyCode ?? request.currency),
          tax: money(tax.Amount ?? Number(totalFare.Amount || 0) - Number(baseFare.Amount || 0), totalFare.CurrencyCode ?? request.currency),
        },
        baggage: [],
        fareRules: array(record(pricing.PTC_FareBreakdowns).PTC_FareBreakdown),
        expiresAt: new Date(Date.now() + this.config.offerTtlSeconds * 1000).toISOString(),
      };
      return {
        offer: flightOffer,
        providerContext: {
          contentSource,
          offerItemIds: [],
          originalOffer: flightOffer,
          rawPricingInformation: pricing,
          searchRequest: request,
        },
      };
    });
  }

  private segmentsForSlice(segments: FlightSegment[], origin: string, destination: string): FlightSegment[] {
    const start = segments.findIndex((segment) => segment.origin === origin);
    if (start < 0) return [];
    const selected: FlightSegment[] = [];
    for (let index = start; index < segments.length; index += 1) {
      const segment = segments[index];
      if (!segment) break;
      selected.push(segment);
      if (segment.destination === destination) return selected;
    }
    return [];
  }
}
