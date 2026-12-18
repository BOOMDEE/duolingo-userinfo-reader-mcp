import { describe, expect, it, vi } from "vitest";
import {
  checkVoidIdReadiness,
  readVoidIdReadiness,
  VOIDID_DISCOVERY_URL,
  VOIDID_HEALTH_URL,
  VOIDID_READINESS_URL,
  VOIDID_TOKEN_URL,
  VOIDID_USERINFO_URL,
  VOIDID_ISSUER,
} from "../src/voidid-discovery";
import { handleVoidIdReadiness, VOIDID_READINESS_PATH } from "../src/voidid-readiness";
import { handleVoidIdCallback, VOIDID_CALLBACK_PATH } from "../src/voidid-oidc-proxy";

const docsOrigin = "https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org";
const metadata = {
  issuer: VOIDID_ISSUER,
  authorization_endpoint: `${VOIDID_ISSUER}/oauth2/authorize`,
  token_endpoint: VOIDID_TOKEN_URL,
  userinfo_endpoint: VOIDID_USERINFO_URL,
  jwks_uri: `${VOIDID_ISSUER}/jwks`,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function makeUpstreamFetch(options: {
  health?: Response;
  discovery?: Response;
} = {}) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === VOIDID_HEALTH_URL) return options.health || jsonResponse({ ok: true, service: "VoidNexus", identity: "VoidID" });
    if (url === VOIDID_DISCOVERY_URL) return options.discovery || jsonResponse(metadata);
    throw new Error(`Unexpected upstream URL: ${url}`);
  });
  return { fetcher: fetcher as typeof fetch, calls };
}

describe("VoidID server-side readiness check", () => {
  it("requires healthy VoidNexus and trusted discovery metadata using only fixed anonymous GETs", async () => {
    const { fetcher, calls } = makeUpstreamFetch();
    await expect(checkVoidIdReadiness(fetcher)).resolves.toEqual(metadata);
    expect(calls.map((call) => call.url).sort()).toEqual([VOIDID_DISCOVERY_URL, VOIDID_HEALTH_URL].sort());
    for (const call of calls) {
      expect(call.init?.method).toBe("GET");
      expect(call.init?.credentials).toBe("omit");
      expect(call.init?.redirect).toBe("error");
      expect(call.init?.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(call.init?.headers).has("Authorization")).toBe(false);
      expect(call.init?.body).toBeUndefined();
    }
  });

  it("fails closed for a non-200 health response or an unhealthy health payload", async () => {
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ health: jsonResponse({}, 503) }).fetcher)).rejects.toThrow(/503/);
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ health: jsonResponse({ ok: false, service: "VoidNexus", identity: "VoidID" }) }).fetcher)).rejects.toThrow(/health/);
  });

  it("fails closed for non-200, invalid JSON content, wrong issuer, or foreign endpoints", async () => {
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ discovery: jsonResponse({}, 502) }).fetcher)).rejects.toThrow(/502/);
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ discovery: new Response("{}", { headers: { "Content-Type": "text/plain" } }) as Response }).fetcher)).rejects.toThrow(/content type/);
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ discovery: jsonResponse({ ...metadata, issuer: "https://attacker.example/api/auth" }) }).fetcher)).rejects.toThrow(/issuer/);
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ discovery: jsonResponse({ ...metadata, token_endpoint: "https://attacker.example/token" }) }).fetcher)).rejects.toThrow(/endpoint/);
    await expect(checkVoidIdReadiness(makeUpstreamFetch({ discovery: jsonResponse({ ...metadata, userinfo_endpoint: `${VOIDID_ISSUER}/userinfo` }) }).fetcher)).rejects.toThrow(/proxy endpoint/);
  });

  it("aborts upstream checks when the timeout expires", async () => {
    const hangingFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })) as unknown as typeof fetch;
    await expect(checkVoidIdReadiness(hangingFetch, 15)).rejects.toThrow();
  });
});

describe("VoidID readiness proxy endpoint", () => {
  it("returns readiness metadata to an allowlisted docs origin and never accepts caller-selected upstreams", async () => {
    const { fetcher, calls } = makeUpstreamFetch();
    const response = await handleVoidIdReadiness(new Request(`https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_READINESS_PATH}`, {
      headers: { Origin: docsOrigin, Accept: "application/json" },
    }), fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(docsOrigin);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ready: true, discovery: metadata });
    expect(calls.map((call) => call.url).sort()).toEqual([VOIDID_DISCOVERY_URL, VOIDID_HEALTH_URL].sort());
  });

  it("returns 503 without metadata when either fixed upstream fails", async () => {
    const { fetcher } = makeUpstreamFetch({ health: jsonResponse({ ok: false }) });
    const response = await handleVoidIdReadiness(new Request("https://mcp.duoinfo.boomdee.dpdns.org/api/voidid-readiness", {
      headers: { Origin: docsOrigin },
    }), fetcher);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ready: false });
  });

  it("allows only the two production docs origins and the local VitePress dev origins", async () => {
    const { fetcher, calls } = makeUpstreamFetch();
    const response = await handleVoidIdReadiness(new Request("https://mcp.duoinfo.boomdee.dpdns.org/api/voidid-readiness", {
      headers: { Origin: "https://evil.example" },
    }), fetcher);
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("answers only GET preflight and never probes upstream for OPTIONS or invalid route inputs", async () => {
    const { fetcher, calls } = makeUpstreamFetch();
    const preflight = await handleVoidIdReadiness(new Request("https://mcp.duoinfo.boomdee.dpdns.org/api/voidid-readiness", {
      method: "OPTIONS",
      headers: { Origin: docsOrigin, "Access-Control-Request-Method": "GET" },
    }), fetcher);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    const post = await handleVoidIdReadiness(new Request("https://mcp.duoinfo.boomdee.dpdns.org/api/voidid-readiness", {
      method: "POST",
      headers: { Origin: docsOrigin },
    }), fetcher);
    expect(post.status).toBe(405);
    const withQuery = await handleVoidIdReadiness(new Request("https://mcp.duoinfo.boomdee.dpdns.org/api/voidid-readiness?url=https://evil.example", {
      headers: { Origin: docsOrigin },
    }), fetcher);
    expect(withQuery.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("lets the browser consume only the app proxy and fails closed for invalid proxy responses", async () => {
    const clientFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(VOIDID_READINESS_URL);
      expect(init?.credentials).toBe("omit");
      return jsonResponse({ ready: true, discovery: metadata });
    }) as unknown as typeof fetch;
    await expect(readVoidIdReadiness(clientFetch)).resolves.toEqual(metadata);

    const unavailable = vi.fn(async () => jsonResponse({ ready: false }, 503)) as unknown as typeof fetch;
    await expect(readVoidIdReadiness(unavailable)).rejects.toThrow(/503/);
    const poisoned = vi.fn(async () => jsonResponse({ ready: true, discovery: { ...metadata, jwks_uri: "https://evil.example/jwks" } })) as unknown as typeof fetch;
    await expect(readVoidIdReadiness(poisoned)).rejects.toThrow(/endpoint/);
    const hanging = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })) as unknown as typeof fetch;
    await expect(readVoidIdReadiness(hanging, 15)).rejects.toThrow();
  });
});

describe("VoidID callback proxy endpoint", () => {
  const callbackPayload = {
    code: "one-time-code",
    client_id: "public-client-id",
    redirect_uri: `${docsOrigin}/PLAYGROUND`,
    code_verifier: "a".repeat(64),
    nonce: "b".repeat(64),
  };

  function makeCallbackFetch(options: { userinfoSub?: string } = {}) {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url === VOIDID_HEALTH_URL) return jsonResponse({ ok: true, service: "VoidNexus", identity: "VoidID" });
      if (url === VOIDID_DISCOVERY_URL) return jsonResponse(metadata);
      if (url === VOIDID_TOKEN_URL) return jsonResponse({ access_token: "server-only-access-token", id_token: "server-only-id-token" });
      if (url === VOIDID_USERINFO_URL) return jsonResponse({ sub: options.userinfoSub || "subject-1", name: "Learner", email: "learner@example.test" });
      throw new Error(`Unexpected upstream URL: ${url}`);
    });
    return { fetcher: fetcher as typeof fetch, calls };
  }

  it("handles the browser's JSON preflight on the app proxy without contacting VoidNexus", async () => {
    const { fetcher, calls } = makeCallbackFetch();
    const response = await handleVoidIdCallback(new Request(`https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_CALLBACK_PATH}`, {
      method: "OPTIONS",
      headers: {
        Origin: docsOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    }), fetcher);
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(docsOrigin);
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe("POST, OPTIONS");
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
    expect(calls).toHaveLength(0);
  });

  it("exchanges the code and calls fixed userinfo server-side, returning only the verified identity", async () => {
    const { fetcher, calls } = makeCallbackFetch();
    const verify = vi.fn(async (_idToken: unknown, _discovery: unknown, clientId: string, nonce: string) => ({
      sub: "subject-1",
      nonce,
      iss: VOIDID_ISSUER,
      aud: clientId,
    })) as never;
    const response = await handleVoidIdCallback(new Request(`https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_CALLBACK_PATH}`, {
      method: "POST",
      headers: { Origin: docsOrigin, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(callbackPayload),
    }), fetcher, verify);
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(docsOrigin);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({ identity: { sub: "subject-1", name: "Learner", email: "learner@example.test" } });
    expect(JSON.stringify(body)).not.toContain("server-only-access-token");
    expect(JSON.stringify(body)).not.toContain("server-only-id-token");
    expect(calls.map((call) => call.url)).toEqual([VOIDID_HEALTH_URL, VOIDID_DISCOVERY_URL, VOIDID_TOKEN_URL, VOIDID_USERINFO_URL]);
    const tokenCall = calls.find((call) => call.url === VOIDID_TOKEN_URL)!;
    expect(tokenCall.init?.method).toBe("POST");
    expect(tokenCall.init?.redirect).toBe("error");
    expect(tokenCall.init?.credentials).toBe("omit");
    expect(String(tokenCall.init?.body)).toContain("code_verifier=");
    expect(new Headers(tokenCall.init?.headers).has("Authorization")).toBe(false);
    const userinfoCall = calls.find((call) => call.url === VOIDID_USERINFO_URL)!;
    expect(userinfoCall.init?.method).toBe("GET");
    expect(userinfoCall.init?.redirect).toBe("error");
    expect(userinfoCall.init?.credentials).toBe("omit");
    expect(new Headers(userinfoCall.init?.headers).get("Authorization")).toBe("Bearer server-only-access-token");
    expect(verify).toHaveBeenCalledWith("server-only-id-token", metadata, callbackPayload.client_id, callbackPayload.nonce);
  });

  it("rejects untrusted origins, callback URIs, and mismatched userinfo subjects", async () => {
    const { fetcher, calls } = makeCallbackFetch();
    const untrustedOrigin = await handleVoidIdCallback(new Request(`https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_CALLBACK_PATH}`, {
      method: "POST",
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify(callbackPayload),
    }), fetcher);
    expect(untrustedOrigin.status).toBe(403);
    expect(calls).toHaveLength(0);

    const untrustedRedirect = await handleVoidIdCallback(new Request(`https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_CALLBACK_PATH}`, {
      method: "POST",
      headers: { Origin: docsOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ ...callbackPayload, redirect_uri: `${docsOrigin}/elsewhere` }),
    }), fetcher);
    expect(untrustedRedirect.status).toBe(400);
    expect(calls).toHaveLength(0);

    const mismatchFetch = makeCallbackFetch({ userinfoSub: "different-subject" });
    const verify = vi.fn(async (_idToken: unknown, _discovery: unknown, _clientId: string, nonce: string) => ({
      sub: "subject-1",
      nonce,
      iss: VOIDID_ISSUER,
      aud: callbackPayload.client_id,
    })) as never;
    const mismatch = await handleVoidIdCallback(new Request(`https://mcp.duoinfo.boomdee.dpdns.org${VOIDID_CALLBACK_PATH}`, {
      method: "POST",
      headers: { Origin: docsOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(callbackPayload),
    }), mismatchFetch.fetcher, verify);
    expect(mismatch.status).toBe(502);
    expect(await mismatch.json()).toEqual({ error: "VoidID authentication failed" });
  });
});
