import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config/providers";
import { SabreMapper } from "../src/providers/sabre/sabre.mapper";

const config = loadConfig({
  NODE_ENV: "test",
  SABRE_ENVIRONMENT: "cert",
  SABRE_USERNAME: "epr",
  SABRE_PASSWORD: "password",
  SABRE_PCC: "ABCD",
} as NodeJS.ProcessEnv);

const search = {
  slices: [{ origin: "DXB", destination: "LHR", departureDate: "2027-02-10" }],
  passengers: { adults: 1, children: 0, infants: 0 },
  cabinClass: "ECONOMY" as const,
  currency: "AED",
  directOnly: false,
};

test("builds a Sabre BFM v5 request", () => {
  const mapper = new SabreMapper(config);
  const body = mapper.toSearchRequest(search);
  const request = body.OTA_AirLowFareSearchRQ;
  assert.equal(request.POS.Source[0].PseudoCityCode, "ABCD");
  assert.equal(request.MaxResponses, "50");
  assert.equal(request.OriginDestinationInformation[0].OriginLocation.LocationCode, "DXB");
  assert.equal(request.TravelerInfoSummary.PriceRequestInformation.CurrencyCode, "AED");
  assert.deepEqual(request.TravelPreferences.TPA_Extensions.DataSources, {
    NDC: "Enable", ATPCO: "Enable", LCC: "Enable",
  });
});

test("maps a grouped itinerary response into a normalized offer", () => {
  const mapper = new SabreMapper(config);
  const offers = mapper.toUnifiedOffers({
    groupedItineraryResponse: {
      scheduleDescs: [{
        id: 1,
        elapsedTime: 450,
        departure: { airport: "DXB", time: "10:00:00+04:00" },
        arrival: { airport: "LHR", time: "14:00:00+00:00" },
        carrier: {
          marketing: "EK",
          marketingFlightNumber: 1,
          operating: { code: "EK" },
          equipment: { code: "388" },
        },
      }],
      legDescs: [{ id: 10, schedules: [{ ref: 1 }] }],
      baggageAllowanceDescs: [{ id: 5, pieceCount: 2 }],
      itineraryGroups: [{
        groupDescription: { legDescriptions: [{ departureDate: "2027-02-10" }] },
        itineraries: [{
          legs: [{ ref: 10 }],
          pricingInformation: [{
            pricingSubsource: "NDC_CONNECTOR",
            offer: { offerId: "offer-1", source: "NDC", timeToLive: 1200 },
            fare: {
              validatingCarrierCode: "EK",
              passengerInfoList: [{ passengerInfo: {
                offerItemId: "item-1",
                fareComponents: [{ segments: [{ segment: { bookingCode: "Y", cabinCode: "Y" } }] }],
                baggageInformation: [{ allowance: { ref: 5 } }],
              } }],
              totalFare: {
                totalPrice: 1500,
                totalTaxAmount: 300,
                baseFareAmount: 1200,
                currency: "AED",
                baseFareCurrency: "AED",
              },
            },
          }],
        }],
      }],
    },
  }, search);

  assert.equal(offers.length, 1);
  const result = offers[0]!;
  assert.equal(result.offer.contentSource, "NDC");
  assert.equal(result.offer.price.total.amount, "1500.00");
  assert.equal(result.offer.segments[0]!.equipment, "388");
  assert.equal(result.offer.segments[0]!.departure, "2027-02-10T10:00:00+04:00");
  assert.deepEqual(result.providerContext.offerItemIds, ["item-1"]);
  assert.equal((result.offer.baggage[0] as any).allowance.pieceCount, 2);
});

test("maps a priced NDC response and replaces booking identifiers", () => {
  const mapper = new SabreMapper(config);
  const original = mapper.toUnifiedOffers({
    OTA_AirLowFareSearchRS: {
      PricedItineraries: { PricedItinerary: [{
        AirItinerary: { OriginDestinationOptions: { OriginDestinationOption: { FlightSegment: {
          DepartureDateTime: "2027-02-10T10:00:00",
          ArrivalDateTime: "2027-02-10T14:00:00",
          FlightNumber: "1",
          DepartureAirport: { LocationCode: "DXB" },
          ArrivalAirport: { LocationCode: "LHR" },
          MarketingAirline: { Code: "EK" },
          OperatingAirline: { Code: "EK" },
          ResBookDesigCode: "Y",
        } } } },
        AirItineraryPricingInfo: {
          PricingSubSource: "NDC",
          ItinTotalFare: {
            BaseFare: { Amount: "100", CurrencyCode: "AED" },
            TotalFare: { Amount: "120", CurrencyCode: "AED" },
          },
        },
      }] },
    },
  }, search)[0]!;

  const priced = mapper.withPricedResponse(original.providerContext, {
    response: { offers: [{
      id: "priced-offer",
      ttl: 900,
      offerItems: [{
        id: "priced-item",
        price: {
          totalAmount: { amount: "125.50", curCode: "AED" },
          baseAmount: { amount: "100.00", curCode: "AED" },
          taxes: { total: { amount: "25.50", curCode: "AED" } },
        },
      }],
    }] },
  });
  assert.equal(priced.providerContext.sabreOfferId, "priced-offer");
  assert.deepEqual(priced.providerContext.offerItemIds, ["priced-item"]);
  assert.equal(priced.offer.price.total.amount, "125.50");
});
