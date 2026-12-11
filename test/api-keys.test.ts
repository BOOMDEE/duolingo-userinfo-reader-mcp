import { afterEach, describe, expect, it, vi } from "vitest";
import type { DurableObjectNamespace, DurableObjectTransaction } from "@cloudflare/workers-types";
import {
  ApiKeyRecordDurableObject,
  ApiKeyServiceError,
  authenticateApiKey,
  createApiKey,
  handleApiKeyManagement,
  listApiKeys,
  revokeApiKey,
} from "../src/api-keys";
import { AccountQuotaDurableObject } from "../src/account-quota";
import { handleRestApiRequest } from "../src/rest-api";
import type { OAuthEnv } from "../src/oauth-types";

type Stored = unknown;

class MemoryStorage {
  private readonly values = new Map<string, Stored>();
  private tail: Promise<void> = Promise.resolve();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async put<T>(key: string, value: T): Promise<void> {
    this.values.set(key, value);
  }

  async transaction<T>(callback: (transaction: DurableObjectTransaction) => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await callback({
        get: async <V = unknown>(key: string) => this.values.get(key) as V | undefined,
        put: async <V>(key: string, value: V) => { this.values.set(key, value); },
      } as unknown as DurableObjectTransaction);
    } finally {
      release();
    }
  }
}

function namespaceFor<T extends { fetch(request: Request): Promise<Response> }>(
  makeObject: (name: string) => T,
): DurableObjectNamespace {
  const objects = new Map<string, T>();
  return {
    getByName(name: string) {
      let object = objects.get(name);
      if (!object) {
        object = makeObject(name);
        objects.set(name, object);
      }
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const request = input instanceof Request ? input : new Request(input, init);
          return object!.fetch(request);
        },
      };
    },
  } as unknown as DurableObjectNamespace;
}

function createTestEnv() {
  const keyStorageById = new Map<string, MemoryStorage>();
  const accountStorageById = new Map<string, MemoryStorage>();
  const env = {
    OAUTH_KV: {} as KVNamespace,
    ACCOUNT_QUOTA: namespaceFor((id) => {
      const storage = new MemoryStorage();
      accountStorageById.set(id, storage);
      return new AccountQuotaDurableObject({ storage } as never, {} as OAuthEnv);
    }),
    API_KEY_STORE: namespaceFor((id) => {
      const storage = new MemoryStorage();
      keyStorageById.set(id, storage);
      return new ApiKeyRecordDurableObject({ storage } as never, {} as OAuthEnv);
    }),
  } as OAuthEnv;
  return { env, keyStorageById, accountStorageById };
}

describe("API keys", () => {
  it("creates a one-time secret, stores only its hash, authenticates, lists, and revokes", async () => {
    const { env, keyStorageById } = createTestEnv();
    const created = await createApiKey(env, "github-123", "  local test  ");
    const apiKey = String(created.apiKey);
    expect(apiKey).toMatch(/^duo_live_[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/);
    expect(created.name).toBe("local test");

    const id = apiKey.match(/^duo_live_([A-Za-z0-9_-]{16})\./)?.[1];
    expect(id).toBeTruthy();
    const record = await keyStorageById.get(id!)?.get<Record<string, unknown>>("api-key-record-v1");
    expect(record?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(record).not.toHaveProperty("apiKey");
    expect(record?.tokenHash).not.toBe(apiKey);

    await expect(authenticateApiKey(env, `Bearer ${apiKey}`)).resolves.toBe("github-123");
    await expect(authenticateApiKey(env, "Bearer invalid")).resolves.toBeNull();
    const listing = await listApiKeys(env, "github-123");
    expect(listing.keys).toHaveLength(1);
    expect(listing.keys[0]).toMatchObject({ id, name: "local test", active: true });
    expect(listing.keys[0]).not.toHaveProperty("apiKey");

    await expect(revokeApiKey(env, "github-123", id!)).resolves.toMatchObject({ id, revoked: true });
    await expect(authenticateApiKey(env, `Bearer ${apiKey}`)).resolves.toBeNull();
    expect((await listApiKeys(env, "github-123")).keys[0]?.active).toBe(false);
  });

  it("limits an account to ten active keys", async () => {
    const { env } = createTestEnv();
    for (let index = 0; index < 10; index += 1) {
      await createApiKey(env, "github-123", `key ${index}`);
    }
    await expect(createApiKey(env, "github-123", "eleventh key")).rejects.toMatchObject({
      status: 429,
      code: "api_key_limit_reached",
    } satisfies Partial<ApiKeyServiceError>);
  });

  it("serves key management through the authenticated OAuth REST endpoints", async () => {
    const { env } = createTestEnv();
    const auth = {
      token: "service-oauth-token",
      audience: "https://mcp.example/mcp",
      scope: ["mcp:read"],
      userId: "github-321",
    };
    const createdResponse = await handleApiKeyManagement(
      new Request("https://mcp.example/mcp/v1/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Playground" }),
      }),
      env,
      auth,
    );
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json() as { id: string; apiKey: string };
    expect(created.apiKey).toMatch(/^duo_live_/);

    const listedResponse = await handleApiKeyManagement(
      new Request("https://mcp.example/mcp/v1/api-keys"),
      env,
      auth,
    );
    expect(await listedResponse.json()).toMatchObject({
      keys: [{ id: created.id, name: "Playground", active: true }],
    });

    const revokedResponse = await handleApiKeyManagement(
      new Request(`https://mcp.example/mcp/v1/api-keys/${created.id}`, { method: "DELETE" }),
      env,
      auth,
    );
    expect(revokedResponse.status).toBe(200);
    expect(await revokedResponse.json()).toMatchObject({ id: created.id, revoked: true });
  });
});

describe("REST API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requires an API key and returns the allowlisted profile plus complete rawData", async () => {
    const { env } = createTestEnv();
    const created = await createApiKey(env, "github-456", "REST test");
    const apiKey = String(created.apiKey);
    const upstreamFetch = vi.fn(async (input: RequestInfo | URL) => {
      const username = new URL(String(input)).searchParams.get("username") ?? "learner";
      return new Response(JSON.stringify({ users: [{
        id: 42,
        username,
        totalXp: 900,
        email: "private@example.test",
        internalFlag: "preserved only in rawData",
      }] }), { headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", upstreamFetch);

    const unauthorized = await handleRestApiRequest(
      new Request("https://mcp.example/api/v1/users/learner"),
      env,
    );
    expect(unauthorized.status).toBe(401);
    expect(upstreamFetch).not.toHaveBeenCalled();

    const response = await handleRestApiRequest(
      new Request("https://mcp.example/api/v1/users/learner", {
        headers: { Authorization: `Bearer ${apiKey}` },
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.json()).toMatchObject({
      username: "learner",
      status: "ok",
      profile: { id: 42, username: "learner", totalXp: 900 },
      rawData: { users: [{ email: "private@example.test", internalFlag: "preserved only in rawData" }] },
    });
  });

  it("accepts batches larger than ten without imposing a fixed username-count limit", async () => {
    const { env } = createTestEnv();
    const created = await createApiKey(env, "github-789", "batch test");
    const names = Array.from({ length: 11 }, (_, index) => `learner_${index}`);
    const upstreamFetch = vi.fn(async (input: RequestInfo | URL) => {
      const username = new URL(String(input)).searchParams.get("username") ?? "";
      return new Response(JSON.stringify({ users: [{ username, totalXp: 10 }] }), {
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", upstreamFetch);

    const response = await handleRestApiRequest(
      new Request("https://mcp.example/api/v1/users/batch", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${String(created.apiKey)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ usernames: names }),
      }),
      env,
    );
    expect(response.status).toBe(200);
    const result = await response.json() as { requested: number; results: Array<{ username: string; rawData: unknown }> };
    expect(result.requested).toBe(11);
    expect(result.results.map((item) => item.username)).toEqual(names);
    expect(result.results.every((item) => item.rawData !== null)).toBe(true);
    expect(upstreamFetch).toHaveBeenCalledTimes(11);
  });
});
