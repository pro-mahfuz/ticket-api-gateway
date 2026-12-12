import axios, { type AxiosInstance, type AxiosRequestConfig, type Method } from "axios";
import type { AppConfig } from "../../config/providers";
import { ProviderError } from "../../core/errors";
import { SabreAuth } from "./sabre.auth";

export class SabreClient {
  private readonly http: AxiosInstance;

  constructor(
    private readonly config: AppConfig,
    private readonly auth: SabreAuth,
    http?: AxiosInstance,
  ) {
    this.http = http ?? axios.create({
      baseURL: config.sabre.baseUrl,
      timeout: config.sabre.timeoutMs,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
    });
  }

  get<T>(url: string, signal?: AbortSignal): Promise<T> {
    return this.request<T>("GET", url, undefined, signal);
  }

  post<T>(url: string, data: unknown, signal?: AbortSignal): Promise<T> {
    return this.request<T>("POST", url, data, signal);
  }

  private async request<T>(method: Method, url: string, data?: unknown, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.auth.getAccessToken();
      const request: AxiosRequestConfig = {
        method,
        url,
        data,
        signal,
        headers: { Authorization: `Bearer ${token}` },
      };
      try {
        const response = await this.http.request<T>(request);

        return response.data;
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 401 && attempt === 0) {
          this.auth.invalidate();
          continue;
        }
        if (axios.isAxiosError(error)) {
          const status = error.response?.status;
          throw new ProviderError(
            `Sabre request failed (${method} ${url})`,
            status && status >= 400 && status < 500 ? status : 502,
            { status, data: error.response?.data },
          );
        }
        throw error;
      }
    }
    throw new ProviderError("Sabre authentication retry failed");
  }
}
