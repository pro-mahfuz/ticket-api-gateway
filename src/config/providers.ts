import "dotenv/config";
import { z } from "zod";

const optionalText = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_KEY: optionalText,
  SABRE_ENVIRONMENT: z.enum(["cert", "production"]).default("cert"),
  SABRE_CLIENT_ID: optionalText,
  SABRE_CLIENT_SECRET: optionalText,
  SABRE_USERNAME: optionalText,
  SABRE_PASSWORD: optionalText,
  SABRE_DOMAIN: z.string().default("AA"),
  SABRE_TOKEN_CREDENTIALS: optionalText,
  SABRE_PCC: optionalText,
  SABRE_REQUESTOR_ID: z.string().default("1"),
  SABRE_COMPANY_CODE: z.string().default("TN"),
  SABRE_BASE_URL: optionalText,
  SABRE_AUTH_URL: optionalText,
  SABRE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(20000),
  SABRE_MAX_RESULTS: z.coerce.number().int().min(1).max(200).default(50),
  OFFER_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(1200),
  REDIS_URL: optionalText,
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env) {
  const env = envSchema.parse(source);
  const defaultBaseUrl = env.SABRE_ENVIRONMENT === "production"
    ? "https://api.platform.sabre.com"
    : "https://api.cert.platform.sabre.com";

  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    apiKey: env.API_KEY,
    redisUrl: env.REDIS_URL,
    offerTtlSeconds: env.OFFER_TTL_SECONDS,
    sabre: {
      environment: env.SABRE_ENVIRONMENT,
      baseUrl: env.SABRE_BASE_URL ?? defaultBaseUrl,
      authUrl: env.SABRE_AUTH_URL ?? `${env.SABRE_BASE_URL ?? defaultBaseUrl}/${env.SABRE_TOKEN_CREDENTIALS ? "v2" : "v3"}/auth/token`,
      clientId: env.SABRE_CLIENT_ID,
      clientSecret: env.SABRE_CLIENT_SECRET,
      username: env.SABRE_USERNAME,
      password: env.SABRE_PASSWORD,
      domain: env.SABRE_DOMAIN,
      tokenCredentials: env.SABRE_TOKEN_CREDENTIALS,
      pcc: env.SABRE_PCC,
      requestorId: env.SABRE_REQUESTOR_ID,
      companyCode: env.SABRE_COMPANY_CODE,
      timeoutMs: env.SABRE_TIMEOUT_MS,
      maxResults: env.SABRE_MAX_RESULTS,
    },
  };
}

export function assertSabreCredentials(config: AppConfig): void {
  if (config.sabre.tokenCredentials) return;
  if (
    !config.sabre.clientId
    || !config.sabre.clientSecret
    || !config.sabre.username
    || !config.sabre.password
    || !config.sabre.pcc
  ) {
    throw new Error(
      "Sabre credentials are missing. Set SABRE_TOKEN_CREDENTIALS for OAuth v2, or set client ID, client secret, EPR username, EPR password, and PCC for OAuth v3.",
    );
  }
}
