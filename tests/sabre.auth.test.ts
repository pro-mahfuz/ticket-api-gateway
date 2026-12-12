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

test("builds OAuth v2 credentials from the literal username string", async () => {
  const calls: Array<{ url: string; body: string; authorization: string }> = [];
  const config = loadConfig({
    NODE_ENV: "test",
    SABRE_USERNAME: "V1:epr-user:PCC1:AA",
    SABRE_PASSWORD: "epr-password",
    SABRE_PCC: "PCC1",
  } as NodeJS.ProcessEnv);
  const auth = new SabreAuth(config, mockHttp(calls));
  await auth.getAccessToken();

  const encodedUser = Buffer.from("V1:epr-user:PCC1:AA").toString("base64");
  const encodedPassword = Buffer.from("epr-password").toString("base64");
  const expectedCredential = Buffer.from(`${encodedUser}:${encodedPassword}`).toString("base64");
  assert.match(calls[0]!.url, /\/v2\/auth\/token$/);
  assert.equal(calls[0]!.body, "grant_type=client_credentials");
  assert.equal(calls[0]!.authorization, `Basic ${expectedCredential}`);
});

test("does not compare or reinterpret fields inside the username string", async () => {
  const calls: Array<{ url: string; body: string; authorization: string }> = [];
  const config = loadConfig({
    NODE_ENV: "test",
    SABRE_USERNAME: "V1:epr-user:PCC1:AA",
    SABRE_PASSWORD: "epr-password",
    SABRE_PCC: "DIFFERENT-PCC",
  } as NodeJS.ProcessEnv);
  const auth = new SabreAuth(config, mockHttp(calls));
  await auth.getAccessToken();

  const encodedUser = Buffer.from("V1:epr-user:PCC1:AA").toString("base64");
  const encodedPassword = Buffer.from("epr-password").toString("base64");
  const expectedCredential = Buffer.from(`${encodedUser}:${encodedPassword}`).toString("base64");
  assert.equal(calls[0]!.authorization, `Basic ${expectedCredential}`);
});


