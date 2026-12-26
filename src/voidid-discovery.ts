export const VOIDID_ISSUER = "https://account.boomdee.dpdns.org/api/auth";
export const VOIDID_HEALTH_URL = "https://account.boomdee.dpdns.org/api/health";
export const VOIDID_DISCOVERY_URL = `${VOIDID_ISSUER}/.well-known/openid-configuration`;
export const VOIDID_TOKEN_URL = `${VOIDID_ISSUER}/oauth2/token`;
export const VOIDID_USERINFO_URL = `${VOIDID_ISSUER}/oauth2/userinfo`;
export const VOIDID_READINESS_URL = "https://mcp.duoinfo.boomdee.dpdns.org/api/voidid-readiness";
export const VOIDID_CALLBACK_PATH = "/api/voidid-callback";
export const VOIDID_CALLBACK_PROXY_URL = `https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_CALLBACK_PATH}`;

export type VoidIdDiscovery = {
  issuer: string;
  jwks_uri: string;
};

export type VoidIdRuntimeMetadata = VoidIdDiscovery & {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
};

async function fetchJson(
  url: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok) throw new Error(`VoidID runtime check failed: ${response.status}`);
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    throw new Error("VoidID runtime check returned an invalid content type");
  }
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("VoidID runtime check returned invalid JSON");
  }
  return body as Record<string, unknown>;
}

export function validateVoidIdDiscovery(value: unknown): VoidIdRuntimeMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("VoidID discovery 响应无效");
  }
  const metadata = value as Record<string, unknown>;
  const issuer = typeof metadata.issuer === "string" ? metadata.issuer : "";
  const authorization_endpoint = typeof metadata.authorization_endpoint === "string" ? metadata.authorization_endpoint : "";
  const token_endpoint = typeof metadata.token_endpoint === "string" ? metadata.token_endpoint : "";
  const userinfo_endpoint = typeof metadata.userinfo_endpoint === "string" ? metadata.userinfo_endpoint : "";
  const jwks_uri = typeof metadata.jwks_uri === "string" ? metadata.jwks_uri : "";
  if (!authorization_endpoint || !token_endpoint || !userinfo_endpoint || !issuer || !jwks_uri) {
    throw new Error("VoidID discovery 缺少必要 endpoint 或 jwks_uri");
  }
  if (issuer !== VOIDID_ISSUER) throw new Error("VoidID discovery issuer 校验失败");
  if (token_endpoint !== VOIDID_TOKEN_URL || userinfo_endpoint !== VOIDID_USERINFO_URL) {
    throw new Error("VoidID discovery proxy endpoint 校验失败");
  }

  const issuerOrigin = new URL(VOIDID_ISSUER).origin;
  for (const endpoint of [authorization_endpoint, token_endpoint, userinfo_endpoint, jwks_uri]) {
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new Error("VoidID discovery endpoint 校验失败");
    }
    if (parsed.protocol !== "https:" || parsed.origin !== issuerOrigin || parsed.username || parsed.password) {
      throw new Error("VoidID discovery endpoint 校验失败");
    }
  }

  return { authorization_endpoint, token_endpoint, userinfo_endpoint, issuer, jwks_uri };
}

/** Check that VoidNexus is healthy and its OIDC discovery metadata is trusted. */
export async function checkVoidIdReadiness(
  fetcher: typeof fetch = fetch,
  timeoutMs = 5_000,
): Promise<VoidIdRuntimeMetadata> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("VoidID runtime check timeout is invalid");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const [health, metadata] = await Promise.all([
      fetchJson(VOIDID_HEALTH_URL, fetcher, controller.signal),
      fetchJson(VOIDID_DISCOVERY_URL, fetcher, controller.signal),
    ]);
    if (health.ok !== true || health.service !== "VoidNexus" || health.identity !== "VoidID") {
      throw new Error("VoidID health check failed");
    }
    return validateVoidIdDiscovery(metadata);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** Read the fixed application readiness proxy from the browser. */
export async function readVoidIdReadiness(
  fetcher: typeof fetch = fetch,
  timeoutMs = 7_000,
): Promise<VoidIdRuntimeMetadata> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("VoidID runtime check timeout is invalid");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(VOIDID_READINESS_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`VoidID readiness proxy failed: ${response.status}`);
    if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      throw new Error("VoidID readiness proxy returned an invalid content type");
    }
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("VoidID readiness proxy returned invalid JSON");
    }
    const payload = body as Record<string, unknown>;
    if (payload.ready !== true) throw new Error("VoidID service is not ready");
    return validateVoidIdDiscovery(payload.discovery);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
