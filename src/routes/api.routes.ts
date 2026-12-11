import { Router } from "express";
import { z } from "zod";
import type { CacheStore } from "../config/redis";
import { createBookingSchema, type BookingReference } from "../core/types/booking.types";
import { searchRequestSchema } from "../core/types/search.types";
import { agentId } from "../middleware/http";
import type { FlightService } from "../services/flight.service";

const offerParams = z.object({ offerId: z.string().uuid() });
const bookingParams = z.object({ id: z.string().trim().min(1).max(32) });
const bookingQuery = z.object({ source: z.enum(["GDS", "NDC", "LCC"]).default("GDS") });

function bookingReference(id: string, source: "GDS" | "NDC" | "LCC"): BookingReference {
  return {
    provider: "SABRE",
    contentSource: source,
    providerBookingId: id,
    ...(source === "NDC" ? { orderId: id } : { pnr: id }),
  };
}

export function createApiRouter(service: FlightService, cache: CacheStore): Router {
  const router = Router();

  router.get("/health", async (_request, response) => {
    const cacheReady = await cache.ping();
    response.status(cacheReady ? 200 : 503).json({
      success: cacheReady,
      status: cacheReady ? "ok" : "degraded",
      dependencies: { cache: cacheReady ? "up" : "down", sabre: "configured" },
      timestamp: new Date().toISOString(),
    });
  });

  router.post("/api/v1/flights/search", async (request, response) => {
    const input = searchRequestSchema.parse(request.body);
    response.json(await service.search(input, agentId(request)));
  });

  router.post("/api/v1/flights/offers/:offerId/revalidate", async (request, response) => {
    const { offerId } = offerParams.parse(request.params);
    response.json({ success: true, offer: await service.revalidate(offerId, agentId(request)) });
  });

  router.post("/api/v1/bookings", async (request, response) => {
    const input = createBookingSchema.parse(request.body);
    const booking = await service.book(input, agentId(request));
    response.status(201).json({ success: true, booking });
  });

  router.get("/api/v1/bookings/:id", async (request, response) => {
    const { id } = bookingParams.parse(request.params);
    const { source } = bookingQuery.parse(request.query);
    response.json({ success: true, booking: await service.retrieve(bookingReference(id, source)) });
  });

  router.post("/api/v1/bookings/:id/cancel", async (request, response) => {
    const { id } = bookingParams.parse(request.params);
    const { source } = bookingQuery.parse(request.query);
    response.json({ success: true, booking: await service.cancel(bookingReference(id, source)) });
  });

  return router;
}
