import cors from "cors";
import express, { type Express } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import pino from "pino";
import pinoHttp from "pino-http";
import type { AppConfig } from "./config/providers";
import { loadConfig } from "./config/providers";
import type { CacheStore } from "./config/redis";
import { createCacheStore } from "./config/redis";
import type { FlightProvider } from "./core/interfaces/flight-provider.interface";
import { apiKeyAuth, errorHandler, notFound } from "./middleware/http";
import { SabreAdapter } from "./providers/sabre/sabre.adapter";
import { SabreAuth } from "./providers/sabre/sabre.auth";
import { SabreClient } from "./providers/sabre/sabre.client";
import { SabreMapper } from "./providers/sabre/sabre.mapper";
import { createApiRouter } from "./routes/api.routes";
import { FlightService } from "./services/flight.service";

export interface AppDependencies {
  config?: AppConfig;
  cache?: CacheStore;
  provider?: FlightProvider;
}

export function createApp(dependencies: AppDependencies = {}): Express {
  const config = dependencies.config ?? loadConfig();
  const cache = dependencies.cache ?? createCacheStore(config.redisUrl);
  const provider = dependencies.provider ?? (() => {
    const auth = new SabreAuth(config);
    const client = new SabreClient(config, auth);
    return new SabreAdapter(config, client, new SabreMapper(config));
  })();
  const service = new FlightService(provider, cache, config);
  const logger = pino({ level: config.nodeEnv === "test" ? "silent" : "info" });

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.locals.cache = cache;
  app.use(pinoHttp({ logger }));
  app.use(helmet());
  app.use(cors({ origin: true, credentials: false }));
  app.use(express.json({ limit: "1mb" }));
  app.use(rateLimit({
    windowMs: 60_000,
    limit: config.nodeEnv === "test" ? 10_000 : 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }));
  app.use(apiKeyAuth(config.apiKey));
  app.use(createApiRouter(service, cache));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
