import {
  checkVoidIdReadiness,
  VOIDID_CALLBACK_PATH,
  VOIDID_TOKEN_URL,
  VOIDID_USERINFO_URL,
} from "./voidid-discovery";
import { verifyVoidIdIdToken } from "./voidid-oidc";
import { handleVoidIdPreflight, isAllowedVoidIdOrigin, voidIdCorsHeaders } from "./voidid-cors";
import type { VerifiedVoidIdClaims } from "./voidid-oidc";

export { VOIDID_CALLBACK_PATH };

const CALLBACK_REDIRECT_URIS = new Set([
  "https://docs.duoinfo.boomdee.dpdns.org/PLAYGROUND",
  "https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND",
  "http://localhost:5173/PLAYGROUND",
  "http://127.0.0.1:5173/PLAYGROUND",
]);
const MAX_REQUEST_BYTES = 8_192;
const UPSTREAM_TIMEOUT_MS = 5_000;

type CallbackRequest = {
  code: string;
  client_id: string;
  redirect_uri: string;
  code_verifier: string;
  nonce: string;
};
type VerifyIdToken = (
  idToken: unknown,
  discovery: Awaited<ReturnType<typeof checkVoidIdReadiness>>,
  clientId: string,
  expectedNonce: string,
) => Promise<VerifiedVoidIdClaims>;

function jsonError(status: number, message: string, headers: Headers): Response {
  headers.set("Allow", "POST, OPTIONS");
  return Response.json({ error: message }, { status, headers });
}

function isCallbackRequest(value: unknown): value is CallbackRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return typeof body.code === "string" && body.code.length > 0 && body.code.length <= 4_096 &&
    !/[\r\n]/.test(body.code) &&
    typeof body.client_id === "string" && body.client_id.length > 0 && body.client_id.length <= 256 &&
    typeof body.redirect_uri === "string" && CALLBACK_REDIRECT_URIS.has(body.redirect_uri) &&
    typeof body.code_verifier === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(body.code_verifier) &&
    typeof body.nonce === "string" && /^[A-Za-z0-9._~-]{16,256}$/.test(body.nonce);
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetcher(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function readJsonObject(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) throw new Error("VoidID upstream rejected the request");
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    throw new Error("VoidID upstream returned a non-JSON response");
  }
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("VoidID upstream returned an invalid response");
  }
  return body as Record<string, unknown>;
}

/**
 * Completes the public OIDC authorization-code flow server-side so the docs
 * origin never calls VoidNexus token, JWKS, or userinfo endpoints directly.
 */
export async function handleVoidIdCallback(
  request: Request,
  fetcher: typeof fetch = fetch,
  verifyIdToken: VerifyIdToken = verifyVoidIdIdToken,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const headers = voidIdCorsHeaders(origin);
  if (url.pathname !== VOIDID_CALLBACK_PATH || url.search) {
    return jsonError(404, "Not found", headers);
  }
  if (!origin || !isAllowedVoidIdOrigin(origin)) {
    return jsonError(403, "Origin not allowed", headers);
  }
  if (request.method === "OPTIONS") {
    return handleVoidIdPreflight(request, "POST", ["Content-Type"]);
  }
  if (request.method !== "POST") return jsonError(405, "Method not allowed", headers);
  const contentType = (request.headers.get("Content-Type") || "").split(";", 1)[0]?.trim().toLowerCase() || "";
  if (contentType !== "application/json") return jsonError(415, "Expected application/json", headers);
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return jsonError(413, "Request body too large", headers);
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return jsonError(400, "Invalid callback request", headers);
  }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
    return jsonError(413, "Request body too large", headers);
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonError(400, "Invalid callback request", headers);
  }
  if (!isCallbackRequest(body)) return jsonError(400, "Invalid callback request", headers);
  if (new URL(body.redirect_uri).origin !== origin) {
    return jsonError(400, "Callback origin does not match redirect URI", headers);
  }

  try {
    const discovery = await checkVoidIdReadiness(fetcher);
    const tokenResponse = await fetchWithTimeout(fetcher, VOIDID_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: body.code,
        client_id: body.client_id,
        redirect_uri: body.redirect_uri,
        code_verifier: body.code_verifier,
      }).toString(),
    });
    const tokenPayload = await readJsonObject(tokenResponse);
    if (typeof tokenPayload.access_token !== "string" || !tokenPayload.access_token ||
        typeof tokenPayload.id_token !== "string" || !tokenPayload.id_token) {
      throw new Error("VoidID token response is incomplete");
    }

    const claims = await verifyIdToken(tokenPayload.id_token, discovery, body.client_id, body.nonce);
    const userinfoResponse = await fetchWithTimeout(fetcher, VOIDID_USERINFO_URL, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${tokenPayload.access_token}`,
      },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    const profile = await readJsonObject(userinfoResponse);
    if (typeof profile.sub !== "string" || profile.sub !== claims.sub) {
      throw new Error("VoidID userinfo subject mismatch");
    }

    const identity: { sub: string; name?: string; email?: string } = { sub: claims.sub };
    if (typeof profile.name === "string") identity.name = profile.name;
    if (typeof profile.email === "string") identity.email = profile.email;
    return Response.json({ identity }, { headers });
  } catch {
    return Response.json({ error: "VoidID authentication failed" }, { status: 502, headers });
  }
}
