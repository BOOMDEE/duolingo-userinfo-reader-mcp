import { describe, expect, it, vi } from "vitest";
import type { DurableObjectState, DurableObjectTransaction } from "@cloudflare/workers-types";
import {
  AccountQuotaDurableObject,
  DEFAULT_REQUEST_LIMIT_PER_HOUR,
  DEFAULT_REQUEST_LIMIT_PER_UTC_DAY,
  MAX_CONFIGURED_REQUEST_LIMIT,
  MAX_API_KEYS_PER_ACCOUNT,
  enforceAccountRequestQuota,
  getRequestQuotaLimits,
  parseRequestLimit,
} from "../src/account-quota";
import type { OAuthEnv } from "../src/oauth-types";

type StoredValue = unknown;

class MemoryDurableStorage {
  private readonly values = new Map<string, StoredValue>();
  private tail: Promise<void> = Promise.resolve();

  async transaction<T>(
    callback: (transaction: DurableObjectTransaction) => Promise<T>,
  ): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await callback({
        get: async <V = unknown>(key: string) => this.values.get(key) as V | undefined,
        put: async <V>(key: string, value: V) => {
          this.values.set(key, value);
        },
      } as unknown as DurableObjectTransaction);
    } finally {
      release();
    }
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }
}

function createQuotaObject(storage: MemoryDurableStorage): AccountQuotaDurableObject {
  const state = { storage } as unknown as DurableObjectState;
  return new AccountQuotaDurableObject(state, {} as OAuthEnv);
}

function consumeRequest(perHour: number, perUtcDay: number): Request {
  return new Request("https://account-quota.internal/consume", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ perHour, perUtcDay }),
  });
}

describe("configurable per-account request quotas", () => {
  it("uses the documented defaults when Cloudflare variables are absent", () => {
    expect(getRequestQuotaLimits({})).toEqual({
      perHour: 200,
      perUtcDay: 400,
    });
    expect(DEFAULT_REQUEST_LIMIT_PER_HOUR).toBe(200);
    expect(DEFAULT_REQUEST_LIMIT_PER_UTC_DAY).toBe(400);
  });

  it("accepts valid Cloudflare Worker variable overrides", () => {
    expect(getRequestQuotaLimits({
      RATE_LIMIT_PER_HOUR: "75",
      RATE_LIMIT_PER_UTC_DAY: "900",
    })).toEqual({ perHour: 75, perUtcDay: 900 });
    expect(parseRequestLimit(" 18 ", 200)).toBe(18);
  });

  it.each(["", "0", "-1", "+2", "1.5", "1e3", "abc", "010", "1000001"])(
    "falls back to the safe default for invalid configured value %j",
    (value) => {
      expect(parseRequestLimit(value, 200)).toBe(200);
    },
  );

  it("validates each window independently and never accepts values above the ceiling", () => {
    expect(getRequestQuotaLimits({
      RATE_LIMIT_PER_HOUR: "12",
      RATE_LIMIT_PER_UTC_DAY: String(MAX_CONFIGURED_REQUEST_LIMIT + 1),
    })).toEqual({ perHour: 12, perUtcDay: 400 });
  });
});

describe("AccountQuotaDurableObject", () => {
  it("atomically enforces the hourly quota across concurrently used Worker instances", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T12:34:56.000Z"));
    try {
      const sharedStorage = new MemoryDurableStorage();
      // Separate class instances stand in for Worker isolates routed to the same
      // per-account Durable Object storage.
      const workerA = createQuotaObject(sharedStorage);
      const workerB = createQuotaObject(sharedStorage);
      const responses = await Promise.all(
        Array.from({ length: 205 }, (_, index) =>
          (index % 2 === 0 ? workerA : workerB).fetch(consumeRequest(200, 400)),
        ),
      );
      expect(responses.filter((response) => response.status === 200)).toHaveLength(200);
      const rejected = responses.filter((response) => response.status === 429);
      expect(rejected).toHaveLength(5);
      expect(rejected[0]?.headers.get("Retry-After")).toBe("1504");
      expect(rejected[0]?.headers.get("X-RateLimit-Limit-Hour")).toBe("200");
      expect(JSON.parse(await rejected[0]!.text())).toMatchObject({
        error: "rate_limit_exceeded",
        exceeded: ["hour"],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("resets hourly windows at UTC hour boundaries and daily windows at UTC midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T23:59:59.000Z"));
    try {
      const hourlyQuota = createQuotaObject(new MemoryDurableStorage());
      expect((await hourlyQuota.fetch(consumeRequest(1, 3))).status).toBe(200);
      const hourlyBlocked = await hourlyQuota.fetch(consumeRequest(1, 3));
      expect(hourlyBlocked.status).toBe(429);
      expect(hourlyBlocked.headers.get("Retry-After")).toBe("1");

      vi.setSystemTime(new Date("2026-12-09T00:00:00.000Z"));
      expect((await hourlyQuota.fetch(consumeRequest(1, 3))).status).toBe(200);

      const dailyQuota = createQuotaObject(new MemoryDurableStorage());
      vi.setSystemTime(new Date("2026-12-08T23:59:59.000Z"));
      expect((await dailyQuota.fetch(consumeRequest(10, 1))).status).toBe(200);
      expect((await dailyQuota.fetch(consumeRequest(10, 1))).status).toBe(429);
      vi.setSystemTime(new Date("2026-12-09T00:00:00.000Z"));
      expect((await dailyQuota.fetch(consumeRequest(10, 1))).status).toBe(200);
      const dailyBlocked = await dailyQuota.fetch(consumeRequest(10, 1));
      expect(dailyBlocked.status).toBe(429);
      expect(JSON.parse(await dailyBlocked.text())).toMatchObject({
        exceeded: ["utcDay"],
        resetAt: {
          hour: "2026-12-09T01:00:00.000Z",
          utcDay: "2026-12-10T00:00:00.000Z",
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns a clear 400 for malformed internal quota requests", async () => {
    const quota = createQuotaObject(new MemoryDurableStorage());
    const response = await quota.fetch(new Request("https://account-quota.internal/consume", {
      method: "POST",
      body: JSON.stringify({ perHour: 0, perUtcDay: 20 }),
    }));
    expect(response.status).toBe(400);
  });

  it("atomically enforces the active API-key limit and permits replacement after revocation", async () => {
    const object = createQuotaObject(new MemoryDurableStorage());
    const register = (index: number) => object.fetch(new Request("https://account-quota.internal/api-keys/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: index.toString(36).padStart(16, "0"),
        name: `key ${index}`,
        prefix: "duo_live_abcdef…",
        createdAt: new Date(index).toISOString(),
      }),
    }));
    const responses = await Promise.all(
      Array.from({ length: MAX_API_KEYS_PER_ACCOUNT + 1 }, (_, index) => register(index + 1)),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(MAX_API_KEYS_PER_ACCOUNT);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(1);

    const id = "0000000000000001";
    const revoked = await object.fetch(new Request("https://account-quota.internal/api-keys/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    }));
    expect(revoked.status).toBe(200);
    expect((await register(MAX_API_KEYS_PER_ACCOUNT + 1)).status).toBe(201);
    const listed = await object.fetch(new Request("https://account-quota.internal/api-keys/list"));
    const payload = await listed.json() as { keys: Array<{ id: string; revokedAt?: string }> };
    expect(payload.keys.find((item) => item.id === id)?.revokedAt).toBeTruthy();
  });
});

describe("enforceAccountRequestQuota", () => {
  it("passes a 429 response from the shared counter through to the caller", async () => {
    const limited = new Response(JSON.stringify({ error: "rate_limit_exceeded" }), { status: 429 });
    const env = {
      ACCOUNT_QUOTA: {
        getByName: (subject: string) => {
          expect(subject).toBe("github-123");
          return { fetch: async () => limited };
        },
      },
      RATE_LIMIT_PER_HOUR: "1",
      RATE_LIMIT_PER_UTC_DAY: "2",
    } as unknown as OAuthEnv;
    await expect(enforceAccountRequestQuota(env, "github-123")).resolves.toBe(limited);
  });

  it("fails closed with 503 when the shared Durable Object cannot be reached", async () => {
    const env = {
      ACCOUNT_QUOTA: {
        getByName: () => ({ fetch: async () => { throw new Error("unavailable"); } }),
      },
    } as unknown as OAuthEnv;
    const response = await enforceAccountRequestQuota(env, "github-123");
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ error: "rate_limit_unavailable" });
  });
});
