import Redis from "ioredis";

export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

type MemoryEntry = { value: string; expiresAt: number };

export class MemoryCacheStore implements CacheStore {
  private readonly entries = new Map<string, MemoryEntry>();

  async get<T>(key: string): Promise<T | null> {
    const item = this.entries.get(key);
    if (!item) return null;
    if (item.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return null;
    }
    return JSON.parse(item.value) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.entries.set(key, {
      value: JSON.stringify(value),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async delete(key: string): Promise<void> { this.entries.delete(key); }
  async ping(): Promise<boolean> { return true; }
  async close(): Promise<void> { this.entries.clear(); }
}

export class RedisCacheStore implements CacheStore {
  private readonly client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.client.on("error", () => undefined);
  }

  private async connect(): Promise<void> {
    if (this.client.status === "wait") await this.client.connect();
  }

  async get<T>(key: string): Promise<T | null> {
    await this.connect();
    const value = await this.client.get(key);
    return value === null ? null : JSON.parse(value) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.connect();
    await this.client.set(key, JSON.stringify(value), "EX", ttlSeconds);
  }

  async delete(key: string): Promise<void> {
    await this.connect();
    await this.client.del(key);
  }

  async ping(): Promise<boolean> {
    try {
      await this.connect();
      return await this.client.ping() === "PONG";
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.client.status !== "end") this.client.disconnect();
  }
}

export function createCacheStore(redisUrl?: string): CacheStore {
  return redisUrl ? new RedisCacheStore(redisUrl) : new MemoryCacheStore();
}
