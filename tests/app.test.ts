import assert from "node:assert/strict";
import test from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config/providers";
import { MemoryCacheStore } from "../src/config/redis";
import type { FlightProvider } from "../src/core/interfaces/flight-provider.interface";
import type { BookingReference } from "../src/core/types/booking.types";
import type { ProviderOffer, SabreOfferContext } from "../src/core/types/offer.types";

const provider: FlightProvider = {
  name: "SABRE",
  async search(): Promise<ProviderOffer[]> { return []; },
  async revalidate(_context: SabreOfferContext): Promise<ProviderOffer> { throw new Error("not called"); },
  async book(): Promise<BookingReference> { throw new Error("not called"); },
  async retrieve(): Promise<unknown> { return {}; },
  async cancel(): Promise<unknown> { return {}; },
};

const config = loadConfig({
  NODE_ENV: "test",
  SABRE_USERNAME: "epr",
  SABRE_PASSWORD: "password",
  SABRE_PCC: "PCC1",
} as NodeJS.ProcessEnv);

test("serves health and validation responses", async () => {
  const cache = new MemoryCacheStore();
  const app = createApp({ config, cache, provider });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json() as any).status, "ok");

    const invalid = await fetch(`http://127.0.0.1:${port}/api/v1/flights/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json() as any).error.code, "VALIDATION_ERROR");
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await cache.close();
  }
});
