import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import type { AppConfig } from "../config/providers";
import type { CacheStore } from "../config/redis";
import { AppError, NotFoundError } from "../core/errors";
import type { FlightProvider } from "../core/interfaces/flight-provider.interface";
import type { BookingReference, CreateBookingRequest } from "../core/types/booking.types";
import type { CachedOffer, FlightOffer, ProviderOffer } from "../core/types/offer.types";
import type { SearchRequest } from "../core/types/search.types";

export class FlightService {
  constructor(
    private readonly provider: FlightProvider,
    private readonly cache: CacheStore,
    private readonly config: AppConfig,
  ) {}

  async search(request: SearchRequest, agentId: string): Promise<{
    success: true;
    searchId: string;
    totalResults: number;
    flights: FlightOffer[];
  }> {
    const searchId = randomUUID();
    const results = await this.provider.search(request, AbortSignal.timeout(this.config.sabre.timeoutMs + 1000));
    const flights: FlightOffer[] = [];

    for (const item of results) {
      const offerId = randomUUID();
      const offer = { ...item.offer, id: offerId };
      const context = { ...item.providerContext, originalOffer: offer };
      const ttl = this.ttlFor(offer);
      if (ttl <= 0) continue;
      await this.cache.set<CachedOffer>(`offer:${offerId}`, { agentId, searchId, offer, context }, ttl);
      flights.push(offer);
    }

    flights.sort((left, right) => new Decimal(left.price.total.amount).comparedTo(right.price.total.amount));
    return { success: true, searchId, totalResults: flights.length, flights };
  }

  async revalidate(offerId: string, agentId: string): Promise<FlightOffer> {
    const cached = await this.requireOffer(offerId, agentId);
    const priced = await this.provider.revalidate(
      cached.context,
      AbortSignal.timeout(this.config.sabre.timeoutMs + 1000),
    );
    const offer = { ...priced.offer, id: offerId };
    const context = { ...priced.providerContext, originalOffer: offer };
    const ttl = this.ttlFor(offer);
    if (ttl <= 0) throw new AppError("The priced offer has already expired", 409, "OFFER_EXPIRED");
    await this.cache.set<CachedOffer>(`offer:${offerId}`, { ...cached, offer, context }, ttl);
    return offer;
  }

  async book(request: CreateBookingRequest, agentId: string): Promise<BookingReference> {
    const cached = await this.requireOffer(request.offerId, agentId);
    this.validatePassengerMix(cached.offer, request);
    const priced = await this.provider.revalidate(cached.context);
    const booking = await this.provider.book(priced.providerContext, request.passengers, request.contact);
    await this.cache.delete(`offer:${request.offerId}`);
    return booking;
  }

  retrieve(reference: BookingReference): Promise<unknown> { return this.provider.retrieve(reference); }
  cancel(reference: BookingReference): Promise<unknown> { return this.provider.cancel(reference); }

  private async requireOffer(offerId: string, agentId: string): Promise<CachedOffer> {
    const cached = await this.cache.get<CachedOffer>(`offer:${offerId}`);
    if (!cached) throw new NotFoundError("Offer not found or expired", "OFFER_NOT_FOUND");
    if (cached.agentId !== agentId) throw new NotFoundError("Offer not found or expired", "OFFER_NOT_FOUND");
    return cached;
  }

  private ttlFor(offer: FlightOffer): number {
    const providerTtl = offer.expiresAt
      ? Math.floor((Date.parse(offer.expiresAt) - Date.now()) / 1000)
      : this.config.offerTtlSeconds;
    return Math.min(this.config.offerTtlSeconds, providerTtl);
  }

  private validatePassengerMix(_offer: FlightOffer, request: CreateBookingRequest): void {
    const adults = request.passengers.filter((p) => p.typeCode === "ADT").length;
    const infants = request.passengers.filter((p) => p.typeCode === "INF").length;
    if (adults < 1 || infants > adults) {
      throw new AppError("Booking requires an adult and no more than one infant per adult", 400, "INVALID_PASSENGERS");
    }
  }
}
