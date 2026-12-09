/**
 * Supplies credentials for outbound API calls. Implementations may cache and
 * refresh tokens (e.g. OAuth client-credentials) — callers just ask for headers.
 * Add your own (signed requests, mTLS headers, …) by implementing this interface.
 */
export interface TokenProvider {
  getAuthHeaders(): Promise<Record<string, string>>;
  /** Forget a cached credential after the API answered 401, so the next call fetches a new one. */
  invalidate?(): void;
}

/** Static bearer token, e.g. from an environment variable. */
export class StaticTokenProvider implements TokenProvider {
  constructor(private readonly token: string, private readonly scheme = "Bearer") {}

  async getAuthHeaders(): Promise<Record<string, string>> {
    return this.token ? { Authorization: `${this.scheme} ${this.token}` } : {};
  }
}

/** HTTP Basic credentials. */
export class BasicAuthProvider extends StaticTokenProvider {
  constructor(username: string, password: string) {
    super(Buffer.from(`${username}:${password}`).toString("base64"), "Basic");
  }
}

/** An API key in a header of the API's choosing, e.g. `X-API-Key` or `Ocp-Apim-Subscription-Key`. */
export class ApiKeyProvider implements TokenProvider {
  constructor(private readonly header: string, private readonly key: string) {}

  async getAuthHeaders(): Promise<Record<string, string>> {
    return { [this.header]: this.key };
  }
}

/** No credentials (mock clients, public endpoints). */
export class NoAuthProvider implements TokenProvider {
  async getAuthHeaders(): Promise<Record<string, string>> {
    return {};
  }
}

export interface ClientCredentialsOptions {
  /** e.g. https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token */
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /** e.g. api://<app-id>/.default */
  scope?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * OAuth 2.0 client-credentials grant (Entra ID, Auth0, Keycloak, …). Caches the token and fetches a
 * new one a minute before it expires (or after a 401); concurrent callers share one in-flight request.
 */
export class ClientCredentialsProvider implements TokenProvider {
  private token?: { value: string; refreshAt: number };
  private inflight?: Promise<string>;
  private readonly now: () => number;

  constructor(private readonly opts: ClientCredentialsOptions) {
    this.now = opts.now ?? Date.now;
  }

  async getAuthHeaders(): Promise<Record<string, string>> {
    if (!this.token || this.token.refreshAt <= this.now()) {
      this.inflight ??= this.fetchToken().finally(() => (this.inflight = undefined));
      await this.inflight;
    }
    return { Authorization: `Bearer ${this.token!.value}` };
  }

  invalidate(): void {
    this.token = undefined;
  }

  private async fetchToken(): Promise<string> {
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: this.opts.clientId, client_secret: this.opts.clientSecret });
    if (this.opts.scope) body.set("scope", this.opts.scope);
    const res = await (this.opts.fetchImpl ?? fetch)(this.opts.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    // Never include the response body: it can echo the client id or describe the secret.
    if (!res.ok) throw new Error(`Token request failed with HTTP ${res.status}`);
    const json = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof json.access_token !== "string" || !json.access_token) throw new Error("Token response had no access_token");
    const ttl = Number(json.expires_in);
    const ttlMs = (Number.isFinite(ttl) && ttl > 0 ? ttl : 300) * 1000;
    // Refresh a minute early, or halfway through a short-lived token.
    this.token = { value: json.access_token, refreshAt: this.now() + ttlMs - Math.min(60_000, ttlMs / 2) };
    return this.token.value;
  }
}
