import { afterEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { verifyVoidIdIdToken } from "../src/voidid-oidc";
// @ts-expect-error Node built-in typings are not part of this browser/Worker project.
import { readFileSync } from "node:fs";

const issuer = "https://account.example.test/api/auth";
const jwksUri = `${issuer}/.well-known/jwks.json`;
const clientId = "voidid-public-client";
const nonce = "nonce-from-session-storage";

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

async function signedToken(pair: KeyPair, claims: Record<string, unknown> = {}) {
  return new SignJWT({ sub: "user-123", nonce, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(issuer)
    .setAudience(clientId)
    .setIssuedAt()
    .setExpirationTime("10 minutes")
    .sign(pair.privateKey);
}

describe("verifyVoidIdIdToken", () => {
  let trusted: KeyPair;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function setup() {
    trusted = await generateKeyPair("RS256");
    const jwk = await exportJWK(trusted.publicKey);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ keys: [{ ...jwk, kid: "test-key", alg: "RS256", use: "sig" }] }), { status: 200, headers: { "Content-Type": "application/json" } })));
  }

  const discovery = { issuer, jwks_uri: jwksUri };

  it("accepts a correctly signed token with a matching nonce", async () => {
    await setup();
    const token = await signedToken(trusted);
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).resolves.toMatchObject({ sub: "user-123", nonce });
  });

  it("rejects a nonce mismatch", async () => {
    await setup();
    const token = await signedToken(trusted, { nonce: "different-nonce" });
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow(/nonce/);
  });

  it("rejects a signed token with no nonce claim", async () => {
    await setup();
    const token = await signedToken(trusted, { nonce: undefined });
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow(/nonce/);
  });

  it("fails closed for a missing token", async () => {
    await setup();
    await expect(verifyVoidIdIdToken(undefined, discovery, clientId, nonce)).rejects.toThrow();
  });

  it("rejects a forged payload even when its decoded claims look valid", async () => {
    await setup();
    const forged = await generateKeyPair("RS256");
    const token = await signedToken(forged);
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow();
  });

  it("rejects an incorrect issuer", async () => {
    await setup();
    const token = await new SignJWT({ sub: "user-123", nonce })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://attacker.example.test")
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("10 minutes")
      .sign(trusted.privateKey);
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow();
  });

  it("rejects an incorrect audience", async () => {
    await setup();
    const token = await new SignJWT({ sub: "user-123", nonce })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(issuer)
      .setAudience("another-client")
      .setIssuedAt()
      .setExpirationTime("10 minutes")
      .sign(trusted.privateKey);
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow();
  });

  it("rejects an expired token", async () => {
    await setup();
    const token = await new SignJWT({ sub: "user-123", nonce })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(issuer)
      .setAudience(clientId)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(trusted.privateKey);
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow();
  });

  it("requires azp when the audience contains multiple values", async () => {
    await setup();
    const token = await new SignJWT({ sub: "user-123", nonce, aud: [clientId, "another-client"] })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime("10 minutes")
      .sign(trusted.privateKey);
    await expect(verifyVoidIdIdToken(token, discovery, clientId, nonce)).rejects.toThrow(/azp/);
  });
});

it("keeps an existing GitHub token on every VoidID verification failure", async () => {
  const source = readFileSync("docs/.vitepress/theme/components/ApiPlayground.vue", "utf8");
  const callback = source.slice(source.indexOf("async function handleVoidIdCallback()"), source.indexOf("async function handleCallback()"));
  expect(callback).toContain("fetch(VOIDID_CALLBACK_PROXY_URL");
  expect(callback).not.toContain("token_endpoint");
  expect(callback).not.toContain("userinfo_endpoint");
  expect(callback).not.toContain("TOKEN_KEY");
  expect(callback).not.toContain("accessToken.value = \"\"");
  expect(callback).not.toContain("sessionStorage.clear");
  expect(callback).toContain("仍可使用 GitHub");
});
