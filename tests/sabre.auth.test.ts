import assert from "node:assert/strict";
import test from "node:test";
import type { AxiosInstance } from "axios";
import { loadConfig } from "../src/config/providers";
import { SabreAuth } from "../src/providers/sabre/sabre.auth";

function mockHttp(calls: Array<{ url: string; body: string; authorization: string }>): AxiosInstance {
  return {
    async post(url: string, body: string, options: any) {
      calls.push({ url, body, authorization: options.headers.Authorization });
      return { data: { access_token: "token", token_type: "bearer", expires_in: 3600 } };
    },
  } as unknown as AxiosInstance;
}

test("uses OAuth v2 for a pre-encoded EPR credential", async () => {
  const calls: Array<{ url: string; body: string; authorization: string }> = [];
  const config = loadConfig({ NODE_ENV: "test", SABRE_TOKEN_CREDENTIALS: "encoded-epr" } as NodeJS.ProcessEnv);
  const auth = new SabreAuth(config, mockHttp(calls));
  assert.equal(await auth.getAccessToken(), "token");
  assert.match(calls[0]!.url, /\/v2\/auth\/token$/);
  assert.equal(calls[0]!.body, "grant_type=client_credentials");
  assert.equal(calls[0]!.authorization, "Basic encoded-epr");
});

test("uses OAuth v3 for application and EPR credentials", async () => {
  const calls: Array<{ url: string; body: string; authorization: string }> = [];
  const config = loadConfig({
    NODE_ENV: "test",
    SABRE_CLIENT_ID: "client",
    SABRE_CLIENT_SECRET: "secret",
    SABRE_USERNAME: "epr",
    SABRE_PASSWORD: "password",
    SABRE_PCC: "PCC1",
    SABRE_DOMAIN: "AA",
  } as NodeJS.ProcessEnv);
  const auth = new SabreAuth(config, mockHttp(calls));
  await auth.getAccessToken();
  assert.match(calls[0]!.url, /\/v3\/auth\/token$/);
  assert.equal(calls[0]!.body, "grant_type=password&username=epr-PCC1-AA&password=password");
  assert.equal(calls[0]!.authorization, `Basic ${Buffer.from("client:secret").toString("base64")}`);
});
