import axios, { type AxiosInstance } from "axios";
import type { AppConfig } from "../../config/providers";
import { assertSabreCredentials } from "../../config/providers";
import { ProviderError } from "../../core/errors";

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export class SabreAuth {
  private token?: { value: string; expiresAt: number };
  private pending?: Promise<string>;

  constructor(
    private readonly config: AppConfig,
    private readonly http: AxiosInstance = axios.create(),
  ) {}

  invalidate(): void { this.token = undefined; }

  async getAccessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    if (this.pending) return this.pending;
    this.pending = this.fetchToken().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async fetchToken(): Promise<string> {
    assertSabreCredentials(this.config);
    const v2 = Boolean(this.config.sabre.tokenCredentials);
    const credentials = this.config.sabre.tokenCredentials
      ?? Buffer.from(`${this.config.sabre.clientId}:${this.config.sabre.clientSecret}`, "utf8").toString("base64");
    const form: Record<string, string> = v2
      ? { grant_type: "client_credentials" }
      : {
          grant_type: "password",
          username: `${this.config.sabre.username}-${this.config.sabre.pcc}-${this.config.sabre.domain}`,
          password: this.config.sabre.password!,
        };

    try {
      const response = await this.http.post<TokenResponse>(
        this.config.sabre.authUrl,
        new URLSearchParams(form).toString(),
        {
          headers: {
            Authorization: `Basic ${credentials}`,
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          timeout: this.config.sabre.timeoutMs,
        },
      );
      const ttl = Math.max(60, Number(response.data.expires_in) || 3600);
      this.token = { value: response.data.access_token, expiresAt: Date.now() + ttl * 1000 };
      return this.token.value;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new ProviderError("Sabre authentication failed", 502, {
          status: error.response?.status,
          data: error.response?.data,
        });
      }
      throw error;
    }
  }
}
