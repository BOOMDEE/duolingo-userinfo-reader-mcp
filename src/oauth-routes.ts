import type {
  AuthRequest,
  AuthorizationError,
  CimdFetchError,
  ConsentDescription,
  OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import {
  enforceRequestBodyLimit,
  MAX_OAUTH_FORM_BODY_BYTES,
} from "./request-limits";
import type { OAuthEnv } from "./oauth-types";

export const SERVICE_NAME = "Duolingo Userinfo Reader MCP";
export const GITHUB_CALLBACK_PATH = "/oauth/github/callback";
export const GITHUB_REQUIRED_SCOPE = "mcp:read";

const MAX_GITHUB_RESPONSE_BYTES = 16 * 1024;
const GITHUB_REQUEST_TIMEOUT_MS = 10_000;
const GITHUB_API_VERSION = "2026-03-10";

type AuthorizationErrorRuntime = {
  isAuthorizationError(error: unknown): error is AuthorizationError;
  isCimdFetchError(error: unknown): error is CimdFetchError;
  authorizationErrorRedirect(
    request: AuthRequest,
    code: "access_denied" | "temporarily_unavailable",
  ): string;
};

type GithubLoginConfig = {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
};

type GithubUpstreamData = {
  codeVerifier: string;
};

type GithubUser = {
  id: string;
};

class GithubRequestFailure extends Error {
  constructor(
    readonly kind: string,
    readonly status?: number,
    readonly oauthError?: string,
  ) {
    super("GitHub OAuth request failed.");
  }
}

function githubFailureDetails(error: unknown): Record<string, string | number> {
  if (!(error instanceof GithubRequestFailure)) {
    return { kind: "network_or_unexpected" };
  }
  const details: Record<string, string | number> = { kind: error.kind };
  if (error.status !== undefined) details.status = error.status;
  if (error.oauthError) details.oauthError = error.oauthError;
  return details;
}

function responseHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  return headers;
}

function textResponse(message: string, status: number): Response {
  const headers = responseHeaders();
  headers.set("Content-Type", "text/plain; charset=utf-8");
  return new Response(message, { status, headers });
}

function redirectResponse(location: string, inputHeaders?: HeadersInit): Response {
  const headers = responseHeaders(inputHeaders);
  headers.set("Location", location);
  return new Response(null, { status: 302, headers });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) =>
    `&#${character.charCodeAt(0)};`,
  );
}

function consentPage(description: ConsentDescription, handle: string): string {
  const clientName = escapeHtml(description.clientName);
  const redirectHost = escapeHtml(description.redirectHost);
  const clientIdentity = description.clientDomain
    ? `Verified client domain: <strong>${escapeHtml(description.clientDomain)}</strong>.`
    : "This client's name and identity have not been independently verified.";
  const requestedScopes = description.scope.length > 0
    ? description.scope.map(escapeHtml).join(", ")
    : "No additional scopes requested.";
  const loopbackWarning = description.redirectIsLoopback
    ? "<p class=warning><strong>Warning:</strong> this sends the authorization response to an app on this computer. Continue only if you started this sign-in from that app.</p>"
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Authorize MCP access</title>
  <style>
    :root { color-scheme: light dark; font: 16px/1.55 system-ui, sans-serif; }
    body { margin: 0; padding: 2rem 1rem; background: Canvas; color: CanvasText; }
    main { max-width: 38rem; margin: 0 auto; }
    h1 { line-height: 1.2; }
    .panel { border: 1px solid GrayText; border-radius: .75rem; padding: 1.25rem; }
    .warning { border-left: .25rem solid #c46b00; padding-left: .75rem; }
    label { display: flex; gap: .65rem; align-items: flex-start; margin: 1.25rem 0; }
    input { margin-top: .35rem; }
    button { font: inherit; padding: .7rem 1rem; border-radius: .5rem; cursor: pointer; }
    .approve { background: #0969da; border: 1px solid #0969da; color: white; }
    .deny { margin-left: .5rem; }
    .muted { color: GrayText; }
  </style>
</head>
<body>
  <main>
    <h1>Allow ${clientName} to use this MCP server?</h1>
    <section class="panel" aria-label="Authorization details">
      <p>${clientIdentity}</p>
      <p>The authorization response will be sent to <strong>${redirectHost}</strong>.</p>
      ${loopbackWarning}
      <p>Requested by this client: <code>${requestedScopes}</code></p>
      <p>This access lets the client call Duolingo profile lookup tools. The returned <code>rawData</code> can contain sensitive or non-public fields, so only continue for a client you trust.</p>
    </section>
    <p>After approval, GitHub will confirm your identity. This service requests no GitHub repository, organization, email, or write permissions.</p>
    <form method="post" action="/authorize">
      <input type="hidden" name="handle" value="${escapeHtml(handle)}">
      <label><input type="checkbox" name="scope" value="${GITHUB_REQUIRED_SCOPE}" checked required> Allow the MCP client to read Duolingo profile data (<code>${GITHUB_REQUIRED_SCOPE}</code>).</label>
      <button class="approve" type="submit" name="decision" value="approve">Continue with GitHub</button>
      <button class="deny" type="submit" name="decision" value="deny" formnovalidate>Deny</button>
    </form>
    <p class="muted">You can close this page to cancel before approving.</p>
  </main>
</body>
</html>`;
}

function getGithubConfig(request: Request, env: OAuthEnv): GithubLoginConfig | null {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  try {
    const requestUrl = new URL(request.url);
    const callback = new URL(GITHUB_CALLBACK_PATH, requestUrl.origin);
    const isLocalHttp =
      callback.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
    if (
      (callback.protocol !== "https:" && !isLocalHttp) ||
      callback.origin !== requestUrl.origin ||
      callback.pathname !== GITHUB_CALLBACK_PATH ||
      callback.username !== "" ||
      callback.password !== "" ||
      callback.search !== "" ||
      callback.hash !== ""
    ) {
      return null;
    }
    return { clientId, clientSecret, callbackUrl: callback.href };
  } catch {
    return null;
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createCodeVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

async function createCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return base64Url(new Uint8Array(digest));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonLimited(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_GITHUB_RESPONSE_BYTES
  ) {
    throw new Error("GitHub response exceeded the safety limit.");
  }

  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_GITHUB_RESPONSE_BYTES) {
      throw new Error("GitHub response exceeded the safety limit.");
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_GITHUB_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("GitHub response exceeded the safety limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

async function fetchGithubJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    GITHUB_REQUEST_TIMEOUT_MS,
  );
  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new GithubRequestFailure("http_error", response.status);
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      throw new GithubRequestFailure("non_json_response", response.status);
    }
    try {
      return await readJsonLimited(response);
    } catch {
      throw new GithubRequestFailure("invalid_or_oversized_json", response.status);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function exchangeGithubCode(
  config: GithubLoginConfig,
  code: string,
  codeVerifier: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.callbackUrl,
    code_verifier: codeVerifier,
  });
  const payload = await fetchGithubJson(
    "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    },
    fetchImpl,
  );
  if (!isRecord(payload) || typeof payload.access_token !== "string") {
    const knownErrors = new Set([
      "bad_verification_code",
      "incorrect_client_credentials",
      "redirect_uri_mismatch",
      "unverified_user_email",
    ]);
    const rawError = isRecord(payload) ? payload.error : undefined;
    const oauthError = typeof rawError === "string" && knownErrors.has(rawError)
      ? rawError
      : undefined;
    throw new GithubRequestFailure(
      oauthError ? "oauth_error" : "invalid_token_response",
      undefined,
      oauthError,
    );
  }
  if (
    payload.access_token.length < 1 ||
    payload.access_token.length > 4096 ||
    /[\r\n]/.test(payload.access_token)
  ) {
    throw new GithubRequestFailure("invalid_access_token");
  }
  return payload.access_token;
}

async function getGithubUser(
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<GithubUser> {
  const payload = await fetchGithubJson(
    "https://api.github.com/user",
    {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": "Duolingo-Userinfo-Reader-MCP",
      },
    },
    fetchImpl,
  );
  if (!isRecord(payload)) {
    throw new GithubRequestFailure("invalid_user_response");
  }

  const rawId = payload.id;
  const id = typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId >= 0
    ? String(rawId)
    : typeof rawId === "string" && /^\d+$/.test(rawId)
      ? rawId
      : "";
  if (!id) {
    throw new GithubRequestFailure("invalid_user_response");
  }
  return { id };
}

async function handleAuthorizeGet(
  request: Request,
  env: OAuthEnv,
  oauth: OAuthHelpers,
  errors: AuthorizationErrorRuntime,
): Promise<Response> {
  let authRequest: AuthRequest;
  try {
    authRequest = await oauth.parseAuthRequest(request);
  } catch (error) {
    if (errors.isAuthorizationError(error)) {
      if (error.redirectTo) return redirectResponse(error.redirectTo);
      return textResponse("This OAuth request could not be validated.", 400);
    }
    if (errors.isCimdFetchError(error)) {
      return textResponse("The OAuth client metadata could not be verified.", 400);
    }
    throw error;
  }

  let description: ConsentDescription;
  try {
    description = await oauth.describeConsent(authRequest);
  } catch (error) {
    if (errors.isAuthorizationError(error)) {
      return textResponse("This OAuth request could not be validated.", 400);
    }
    if (errors.isCimdFetchError(error)) {
      return textResponse("The OAuth client metadata could not be verified.", 400);
    }
    throw error;
  }

  if (!getGithubConfig(request, env)) {
    return textResponse("GitHub sign-in is not configured for this service.", 503);
  }

  const consent = await oauth.beginConsent(authRequest);
  const headers = responseHeaders(consent.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  // Browsers apply form-action to redirects as well as the initial POST. The
  // approved POST redirects to GitHub; a denied POST redirects to the already
  // validated client URI. Restrict both to their exact origins, without a wildcard.
  const redirectUrl = new URL(description.redirectUri);
  const clientOrigin = ["http:", "https:"].includes(redirectUrl.protocol)
    ? ` ${redirectUrl.origin}`
    : "";
  headers.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://github.com${clientOrigin}; base-uri 'none'; frame-ancestors 'none'`,
  );
  headers.set("X-Frame-Options", "DENY");
  return new Response(consentPage(description, consent.handle), {
    status: 200,
    headers,
  });
}

async function handleAuthorizePost(
  request: Request,
  env: OAuthEnv,
  oauth: OAuthHelpers,
  errors: AuthorizationErrorRuntime,
): Promise<Response> {
  const limited = await enforceRequestBodyLimit(
    request,
    MAX_OAUTH_FORM_BODY_BYTES,
  );
  if (limited.response) return limited.response;
  const boundedRequest = limited.request;

  if (
    !(boundedRequest.headers.get("content-type") ?? "")
      .toLowerCase()
      .startsWith("application/x-www-form-urlencoded")
  ) {
    return textResponse("Invalid authorization form.", 400);
  }

  let form: FormData;
  try {
    form = await boundedRequest.formData();
  } catch {
    return textResponse("Invalid authorization form.", 400);
  }

  const handleValue = form.get("handle");
  const handle = typeof handleValue === "string" ? handleValue : "";
  if (!handle || handle.length > 1024) {
    return textResponse("This authorization form has expired. Start again.", 400);
  }

  if (form.get("decision") !== "approve") {
    try {
      const denied = await oauth.denyConsent(boundedRequest, handle);
      return redirectResponse(denied.redirectTo, denied.headers);
    } catch (error) {
      if (errors.isAuthorizationError(error)) {
        return textResponse("This authorization form has expired. Start again.", 400);
      }
      throw error;
    }
  }

  const config = getGithubConfig(request, env);
  if (!config) {
    return textResponse("GitHub sign-in is not configured for this service.", 503);
  }

  const requestedScopes = form.getAll("scope").map(String);
  if (!requestedScopes.includes(GITHUB_REQUIRED_SCOPE)) {
    try {
      const denied = await oauth.denyConsent(boundedRequest, handle, {
        description: "The required read scope was not approved.",
      });
      return redirectResponse(denied.redirectTo, denied.headers);
    } catch (error) {
      if (errors.isAuthorizationError(error)) {
        return textResponse("This authorization form has expired. Start again.", 400);
      }
      throw error;
    }
  }

  let approved;
  try {
    approved = await oauth.approveConsent(boundedRequest, handle, {
      scope: [GITHUB_REQUIRED_SCOPE],
    });
  } catch (error) {
    if (errors.isAuthorizationError(error)) {
      return textResponse("This authorization form has expired or is invalid.", 400);
    }
    throw error;
  }

  const codeVerifier = createCodeVerifier();
  const upstream = await oauth.beginUpstream(approved.request, {
    data: { codeVerifier } satisfies GithubUpstreamData,
    headers: approved.headers,
  });
  const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", config.clientId);
  authorizeUrl.searchParams.set("redirect_uri", config.callbackUrl);
  authorizeUrl.searchParams.set("state", upstream.state);
  authorizeUrl.searchParams.set(
    "code_challenge",
    await createCodeChallenge(codeVerifier),
  );
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  return redirectResponse(authorizeUrl.toString(), upstream.headers);
}

async function handleGithubCallback(
  request: Request,
  env: OAuthEnv,
  oauth: OAuthHelpers,
  errors: AuthorizationErrorRuntime,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const config = getGithubConfig(request, env);
  if (!config) {
    return textResponse("GitHub sign-in is not configured for this service.", 503);
  }

  let transaction;
  try {
    transaction = await oauth.finishUpstream<GithubUpstreamData>(request);
  } catch (error) {
    if (errors.isAuthorizationError(error)) {
      return textResponse("This GitHub sign-in has expired or is invalid. Start again.", 400);
    }
    throw error;
  }

  const query = new URL(request.url).searchParams;
  const githubError = query.get("error");
  if (githubError) {
    return redirectResponse(
      errors.authorizationErrorRedirect(transaction.request, "access_denied"),
      transaction.headers,
    );
  }

  const code = query.get("code") ?? "";
  const codeVerifier = transaction.data?.codeVerifier;
  if (
    !code ||
    code.length > 2048 ||
    typeof codeVerifier !== "string" ||
    codeVerifier.length < 43 ||
    codeVerifier.length > 128
  ) {
    return redirectResponse(
      errors.authorizationErrorRedirect(
        transaction.request,
        "temporarily_unavailable",
      ),
      transaction.headers,
    );
  }

  let accessToken: string;
  try {
    accessToken = await exchangeGithubCode(
      config,
      code,
      codeVerifier,
      fetchImpl,
    );
  } catch (error) {
    console.warn("github_oauth_upstream_failure", {
      stage: "token_exchange",
      ...githubFailureDetails(error),
    });
    return redirectResponse(
      errors.authorizationErrorRedirect(
        transaction.request,
        "temporarily_unavailable",
      ),
      transaction.headers,
    );
  }

  let githubUser: GithubUser;
  try {
    githubUser = await getGithubUser(accessToken, fetchImpl);
  } catch (error) {
    console.warn("github_oauth_upstream_failure", {
      stage: "user_lookup",
      ...githubFailureDetails(error),
    });
    return redirectResponse(
      errors.authorizationErrorRedirect(
        transaction.request,
        "temporarily_unavailable",
      ),
      transaction.headers,
    );
  }

  const { redirectTo } = await oauth.completeAuthorization({
    request: transaction.request,
    userId: `github-${githubUser.id}`,
    metadata: { provider: "github" },
    scope: transaction.request.scope.filter(
      (scope) => scope === GITHUB_REQUIRED_SCOPE,
    ),
    props: {},
  });
  return redirectResponse(redirectTo, transaction.headers);
}

export async function handleOAuthRoute(
  request: Request,
  env: OAuthEnv,
  oauth: OAuthHelpers,
  errors: AuthorizationErrorRuntime,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/health" && request.method === "GET") {
    return Response.json(
      { status: "ok", service: SERVICE_NAME, mcpEndpoint: "/mcp" },
      { headers: responseHeaders() },
    );
  }
  if (url.pathname === "/authorize" && request.method === "GET") {
    return handleAuthorizeGet(request, env, oauth, errors);
  }
  if (url.pathname === "/authorize" && request.method === "POST") {
    return handleAuthorizePost(request, env, oauth, errors);
  }
  if (
    url.pathname === GITHUB_CALLBACK_PATH &&
    request.method === "GET"
  ) {
    return handleGithubCallback(request, env, oauth, errors, fetchImpl);
  }
  if (url.pathname === "/authorize" || url.pathname === GITHUB_CALLBACK_PATH) {
    return textResponse("Method not allowed.", 405);
  }

  return Response.json(
    { error: "Not found", mcpEndpoint: "/mcp", healthEndpoint: "/health" },
    { status: 404, headers: responseHeaders() },
  );
}
