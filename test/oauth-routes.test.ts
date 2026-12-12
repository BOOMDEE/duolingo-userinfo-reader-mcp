import { describe, expect, it, vi } from "vitest";
import type {
  AuthorizationError,
  CimdFetchError,
  AuthRequest,
  ConsentDescription,
  OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import {
  GITHUB_CALLBACK_PATH,
  GITHUB_REQUIRED_SCOPE,
  handleOAuthRoute,
} from "../src/oauth-routes";
import type { OAuthEnv } from "../src/oauth-types";

const env: OAuthEnv = {
  OAUTH_KV: {} as KVNamespace,
  ACCOUNT_QUOTA: {} as DurableObjectNamespace,
  API_KEY_STORE: {} as DurableObjectNamespace,
  GITHUB_CLIENT_ID: "test-client-id",
  GITHUB_CLIENT_SECRET: "test-client-secret",
};

function oauthErrors() {
  return {
    isAuthorizationError: (_error: unknown): _error is AuthorizationError => false,
    isCimdFetchError: (_error: unknown): _error is CimdFetchError => false,
    authorizationErrorRedirect: vi.fn((_request: AuthRequest, code: string) =>
      `https://client.example/callback?error=${encodeURIComponent(code)}`,
    ),
  };
}

function makeOAuth(overrides: Record<string, unknown> = {}): OAuthHelpers {
  return {
    parseAuthRequest: vi.fn(async () => ({ clientId: "test-client" } as AuthRequest)),
    describeConsent: vi.fn(async () => ({
      clientId: "test-client",
      clientName: "Example MCP client",
      redirectUri: "https://client.example/callback",
      redirectHost: "client.example",
      clientDomain: "client.example",
      scope: [GITHUB_REQUIRED_SCOPE],
      redirectIsLoopback: false,
    } as ConsentDescription)),
    beginConsent: vi.fn(async () => ({ handle: "opaque-handle", headers: new Headers() })),
    approveConsent: vi.fn(async () => ({
      request: { scope: [GITHUB_REQUIRED_SCOPE] } as AuthRequest,
      headers: new Headers(),
    })),
    denyConsent: vi.fn(async () => ({ redirectTo: "https://client.example/callback?error=access_denied", headers: new Headers() })),
    beginUpstream: vi.fn(async () => ({ state: "one-time-state", headers: new Headers() })),
    finishUpstream: vi.fn(async () => ({
      request: { scope: [GITHUB_REQUIRED_SCOPE] } as AuthRequest,
      data: { codeVerifier: "A".repeat(43) },
      headers: new Headers(),
    })),
    completeAuthorization: vi.fn(async () => ({ redirectTo: "https://client.example/callback?code=issued-code" })),
    ...overrides,
  } as unknown as OAuthHelpers;
}

describe("handleOAuthRoute", () => {
  it("keeps the health endpoint public", async () => {
    const response = await handleOAuthRoute(
      new Request("https://mcp.example/health"),
      env,
      makeOAuth(),
      oauthErrors(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "ok", mcpEndpoint: "/mcp" });
  });

  it("fails closed when GitHub OAuth credentials are not configured", async () => {
    const oauth = makeOAuth();
    const response = await handleOAuthRoute(
      new Request("https://mcp.example/authorize?client_id=test&response_type=code"),
      { OAUTH_KV: env.OAUTH_KV, ACCOUNT_QUOTA: env.ACCOUNT_QUOTA, API_KEY_STORE: env.API_KEY_STORE },
      oauth,
      oauthErrors(),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("test-client-secret");
    expect(oauth.beginConsent).not.toHaveBeenCalled();
  });

  it("renders an unframeable, no-store per-client consent page before GitHub sign-in", async () => {
    const response = await handleOAuthRoute(
      new Request("https://mcp.example/authorize?client_id=test&response_type=code"),
      env,
      makeOAuth(),
      oauthErrors(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("content-security-policy")).toContain(
      "form-action 'self' https://github.com https://client.example;",
    );
    const html = await response.text();
    expect(html).toContain("Continue with GitHub");
    expect(html).toContain("rawData");
    expect(html).toContain(GITHUB_REQUIRED_SCOPE);
    expect(html).toContain("no GitHub repository, organization, email, or write permissions");
  });

  it("allows a validated loopback client origin for the consent redirect", async () => {
    const oauth = makeOAuth({
      describeConsent: vi.fn(async () => ({
        clientId: "local-client",
        clientName: "Local MCP client",
        redirectUri: "http://127.0.0.1:18851/callback",
        redirectHost: "127.0.0.1",
        clientDomain: "",
        scope: [GITHUB_REQUIRED_SCOPE],
        redirectIsLoopback: true,
      } as ConsentDescription)),
    });
    const response = await handleOAuthRoute(
      new Request("https://mcp.example/authorize?client_id=local&response_type=code"),
      env,
      oauth,
      oauthErrors(),
    );
    expect(response.headers.get("content-security-policy")).toContain(
      "form-action 'self' https://github.com http://127.0.0.1:18851;",
    );
  });

  it("rejects malformed authorization forms before invoking consent helpers", async () => {
    const oauth = makeOAuth();
    const response = await handleOAuthRoute(
      new Request("https://mcp.example/authorize", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "decision=approve",
      }),
      env,
      oauth,
      oauthErrors(),
    );
    expect(response.status).toBe(400);
    expect(oauth.approveConsent).not.toHaveBeenCalled();
  });

  it("requires mcp:read consent and starts GitHub OAuth with PKCE and state", async () => {
    const oauth = makeOAuth();
    const form = new URLSearchParams({
      handle: "opaque-handle",
      decision: "approve",
      scope: GITHUB_REQUIRED_SCOPE,
    });
    const response = await handleOAuthRoute(
      new Request("http://localhost:8787/authorize", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form,
      }),
      env,
      oauth,
      oauthErrors(),
    );
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("state")).toBe("one-time-state");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.has("scope")).toBe(false);
    const upstreamOptions = vi.mocked(oauth.beginUpstream).mock.calls[0]?.[1];
    expect(upstreamOptions?.data).toMatchObject({ codeVerifier: expect.any(String) });
    const savedData = upstreamOptions?.data as { codeVerifier?: string } | undefined;
    expect(savedData?.codeVerifier).toBeTruthy();
    expect(location.toString()).not.toContain(savedData!.codeVerifier!);
  });

  it("denies when the required MCP scope was not approved", async () => {
    const oauth = makeOAuth();
    const form = new URLSearchParams({ handle: "opaque-handle", decision: "approve" });
    const response = await handleOAuthRoute(
      new Request("https://mcp.example/authorize", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form,
      }),
      env,
      oauth,
      oauthErrors(),
    );
    expect(response.status).toBe(302);
    expect(oauth.denyConsent).toHaveBeenCalled();
    expect(oauth.beginUpstream).not.toHaveBeenCalled();
  });

  it("completes GitHub identity verification without storing the GitHub access token", async () => {
    const oauth = makeOAuth();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://github.com/login/oauth/access_token") {
        expect(init?.method).toBe("POST");
        expect(init?.redirect).toBe("error");
        expect(String(init?.body)).toContain("code_verifier=");
        return new Response(JSON.stringify({ access_token: "test-upstream-token" }), {
          headers: { "content-type": "application/json" },
        });
      }
      expect(url).toBe("https://api.github.com/user");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-upstream-token");
      return new Response(JSON.stringify({ id: 123456 }), {
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const response = await handleOAuthRoute(
      new Request(`http://localhost:8787${GITHUB_CALLBACK_PATH}?code=temporary-code&state=opaque`),
      env,
      oauth,
      oauthErrors(),
      fetchImpl,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://client.example/callback?code=issued-code");
    const completion = vi.mocked(oauth.completeAuthorization).mock.calls[0]?.[0];
    expect(completion).toMatchObject({
      userId: "github-123456",
      metadata: { provider: "github" },
      scope: [GITHUB_REQUIRED_SCOPE],
    });
    expect(JSON.stringify(completion)).not.toContain("test-upstream-token");
  });

  it("does not call GitHub when the OAuth provider rejects the callback transaction", async () => {
    const stateFailure = new Error("invalid upstream state");
    const oauth = makeOAuth({
      finishUpstream: vi.fn(async () => {
        throw stateFailure;
      }),
    });
    const errors = {
      ...oauthErrors(),
      isAuthorizationError: (error: unknown): error is AuthorizationError =>
        error === stateFailure,
    };
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const response = await handleOAuthRoute(
      new Request(`https://mcp.example${GITHUB_CALLBACK_PATH}?code=temporary-code&state=invalid`),
      env,
      oauth,
      errors,
      fetchImpl,
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("expired or is invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(oauth.completeAuthorization).not.toHaveBeenCalled();
  });

  it("returns a safe client error when the callback has no code", async () => {
    const errors = oauthErrors();
    const response = await handleOAuthRoute(
      new Request(`https://mcp.example${GITHUB_CALLBACK_PATH}?state=opaque`),
      env,
      makeOAuth(),
      errors,
      vi.fn() as unknown as typeof fetch,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("error=temporarily_unavailable");
  });

  it("logs only safe GitHub token-exchange diagnostics", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      error: "incorrect_client_credentials",
      error_description: "DO_NOT_LOG_RESPONSE_DETAILS",
    }), { headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    try {
      const response = await handleOAuthRoute(
        new Request(`https://mcp.example${GITHUB_CALLBACK_PATH}?code=DO_NOT_LOG_AUTH_CODE&state=opaque`),
        env,
        makeOAuth(),
        oauthErrors(),
        fetchImpl,
      );
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toContain("error=temporarily_unavailable");
      expect(warn).toHaveBeenCalledWith("github_oauth_upstream_failure", {
        stage: "token_exchange",
        kind: "oauth_error",
        oauthError: "incorrect_client_credentials",
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain("DO_NOT_LOG_");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("test-client-secret");
    } finally {
      warn.mockRestore();
    }
  });

  it("maps GitHub cancellation to access_denied without calling GitHub APIs", async () => {
    const errors = oauthErrors();
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const response = await handleOAuthRoute(
      new Request(`https://mcp.example${GITHUB_CALLBACK_PATH}?error=access_denied&state=opaque`),
      env,
      makeOAuth(),
      errors,
      fetchImpl,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("error=access_denied");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects unsupported OAuth route methods", async () => {
    const response = await handleOAuthRoute(
      new Request(`https://mcp.example${GITHUB_CALLBACK_PATH}`, { method: "POST" }),
      env,
      makeOAuth(),
      oauthErrors(),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
