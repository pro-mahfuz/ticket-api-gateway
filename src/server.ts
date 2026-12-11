import { createApp } from "./app";
import { loadConfig } from "./config/providers";
import type { CacheStore } from "./config/redis";

const config = loadConfig();
const app = createApp({ config });
const server = app.listen(config.port, () => {
  console.log(`Sabre ticket API gateway listening on port ${config.port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`${signal} received, shutting down`);
  server.close(async () => {
    const cache = app.locals.cache as CacheStore | undefined;
    await cache?.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => { void shutdown("SIGINT"); });
process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
