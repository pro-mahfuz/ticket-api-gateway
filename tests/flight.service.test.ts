import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config/providers";
import { MemoryCacheStore } from "../src/config/redis";
import { NotFoundError } from "../src/core/errors";
import type { FlightProvider } from "../src/core/interfaces/flight-provider.interface";
import type { BookingReference } from "../src/core/types/booking.types";
import type { FlightOffer, ProviderOffer, SabreOfferContext } from "../src/core/types/offer.types";
import { FlightService } from "../src/services/flight.service";

const config = loadConfig({
  NODE_ENV: "test",
  SABRE_USERNAME: "epr",
  SABRE_PASSWORD: "password",
  SABRE_PCC: "PCC1",
} as NodeJS.ProcessEnv);

function providerOffer(): ProviderOffer {
  const offer: FlightOffer = {
    id: "temporary",
    provider: "SABRE",
    contentSource: "NDC",
    segments: [],
    price: { total: { amount: "20.00", currency: "USD" } },
    baggage: [],
    fareRules: [],
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  return {
    offer,
    providerContext: {
      contentSource: "NDC",
      sabreOfferId: "sabre-offer",
      offerItemIds: ["item"],
      originalOffer: offer,
      rawPricingInformation: {},
    },
  };
}

class MockProvider implements FlightProvider {
  readonly name = "SABRE" as const;
  async search(): Promise<ProviderOffer[]> { return [providerOffer()]; }
  async revalidate(context: SabreOfferContext): Promise<ProviderOffer> {
    return { offer: { ...context.originalOffer, price: { total: { amount: "22.00", currency: "USD" } } }, providerContext: context };
  }
  async book(): Promise<BookingReference> {
    return { provider: "SABRE", contentSource: "NDC", orderId: "ORDER1", providerBookingId: "ORDER1" };
  }
  async retrieve(): Promise<unknown> { return {}; }
  async cancel(): Promise<unknown> { return {}; }
}

const searchRequest = {
  slices: [{ origin: "DXB", destination: "LHR", departureDate: "2027-02-10" }],
  passengers: { adults: 1, children: 0, infants: 0 },
  cabinClass: "ECONOMY" as const,
  currency: "USD",
  directOnly: false,
};

test("stores, sorts, and revalidates offers for the owning agent", async () => {
  const service = new FlightService(new MockProvider(), new MemoryCacheStore(), config);
  const result = await service.search(searchRequest, "agent-a");
  assert.equal(result.totalResults, 1);
  assert.match(result.flights[0]!.id, /^[0-9a-f-]{36}$/);
  const priced = await service.revalidate(result.flights[0]!.id, "agent-a");
  assert.equal(priced.price.total.amount, "22.00");
});

test("does not expose cached offers to another agent", async () => {
  const service = new FlightService(new MockProvider(), new MemoryCacheStore(), config);
  const result = await service.search(searchRequest, "agent-a");
  await assert.rejects(
    () => service.revalidate(result.flights[0]!.id, "agent-b"),
    (error: unknown) => error instanceof NotFoundError,
  );
});

test("consumes an offer after a successful booking", async () => {
  const service = new FlightService(new MockProvider(), new MemoryCacheStore(), config);
  const result = await service.search(searchRequest, "agent-a");
  const offerId = result.flights[0]!.id;
  const booking = await service.book({
    offerId,
    passengers: [{ typeCode: "ADT", givenName: "JOHN", surname: "DOE" }],
    contact: { phone: "971500000000" },
  }, "agent-a");
  assert.equal(booking.providerBookingId, "ORDER1");
  await assert.rejects(() => service.revalidate(offerId, "agent-a"), NotFoundError);
});
