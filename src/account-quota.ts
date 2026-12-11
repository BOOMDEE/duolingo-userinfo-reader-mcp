import type { DurableObjectStorage, DurableObjectState } from "@cloudflare/workers-types";
import type { OAuthEnv } from "./oauth-types";

export const DEFAULT_REQUEST_LIMIT_PER_HOUR = 200;
export const DEFAULT_REQUEST_LIMIT_PER_UTC_DAY = 400;
export const MAX_CONFIGURED_REQUEST_LIMIT = 1_000_000;

const HOUR_MS = 60 * 60 * 1_000;
const UTC_DAY_MS = 24 * HOUR_MS;
const STORAGE_KEY = "account-request-quota-v1";
const MAX_QUOTA_REQUEST_BYTES = 256;

type RequestQuotaLimits = {
  perHour: number;
  perUtcDay: number;
};

type StoredBuckets = {
  hourBucket: number;
  hourCount: number;
  dayBucket: number;
  dayCount: number;
};

type QuotaResult = {
  allowed: boolean;
  limits: RequestQuotaLimits;
  remaining: RequestQuotaLimits;
  resetAt: { hour: number; utcDay: number };
  exceeded: Array<"hour" | "utcDay">;
};

export type ApiKeyIndexEntry = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  revokedAt?: string;
};

export const MAX_API_KEYS_PER_ACCOUNT = 10;
const MAX_API_KEY_HISTORY_PER_ACCOUNT = 50;
const API_KEYS_STORAGE_KEY = "account-api-keys-v1";
const MAX_API_KEY_INDEX_BODY_BYTES = 4 * 1024;

export type RequestQuotaEnvironment = Pick<
  OAuthEnv,
  | "ACCOUNT_QUOTA"
  | "RATE_LIMIT_PER_HOUR"
  | "RATE_LIMIT_PER_UTC_DAY"
>;

/**
 * Parse one deployment setting. Missing or malformed values fail back to the
 * documented default rather than disabling the account-level protection.
 */
export function parseRequestLimit(
  rawValue: string | undefined,
  defaultValue: number,
): number {
  if (rawValue === undefined) return defaultValue;
  const value = rawValue.trim();
  if (!/^[1-9]\d*$/.test(value)) return defaultValue;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > MAX_CONFIGURED_REQUEST_LIMIT) {
    return defaultValue;
  }
  return parsed;
}

export function getRequestQuotaLimits(
  env: Pick<OAuthEnv, "RATE_LIMIT_PER_HOUR" | "RATE_LIMIT_PER_UTC_DAY">,
): RequestQuotaLimits {
  return {
    perHour: parseRequestLimit(
      env.RATE_LIMIT_PER_HOUR,
      DEFAULT_REQUEST_LIMIT_PER_HOUR,
    ),
    perUtcDay: parseRequestLimit(
      env.RATE_LIMIT_PER_UTC_DAY,
      DEFAULT_REQUEST_LIMIT_PER_UTC_DAY,
    ),
  };
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function jsonResponse(data: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

function rateLimitHeaders(result: QuotaResult, retryAfterSeconds?: number): Headers {
  const headers = new Headers({ "Cache-Control": "no-store" });
  headers.set("X-RateLimit-Limit-Hour", String(result.limits.perHour));
  headers.set("X-RateLimit-Remaining-Hour", String(result.remaining.perHour));
  headers.set("X-RateLimit-Reset-Hour", String(result.resetAt.hour));
  headers.set("X-RateLimit-Limit-UTC-Day", String(result.limits.perUtcDay));
  headers.set("X-RateLimit-Remaining-UTC-Day", String(result.remaining.perUtcDay));
  headers.set("X-RateLimit-Reset-UTC-Day", String(result.resetAt.utcDay));
  if (retryAfterSeconds !== undefined) {
    headers.set("Retry-After", String(retryAfterSeconds));
  }
  return headers;
}

function readLimits(value: unknown): RequestQuotaLimits | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const limits = value as Record<string, unknown>;
  if (
    !isPositiveSafeInteger(limits.perHour) ||
    !isPositiveSafeInteger(limits.perUtcDay) ||
    limits.perHour > MAX_CONFIGURED_REQUEST_LIMIT ||
    limits.perUtcDay > MAX_CONFIGURED_REQUEST_LIMIT
  ) {
    return null;
  }
  return { perHour: limits.perHour, perUtcDay: limits.perUtcDay };
}

function validStoredBuckets(value: unknown): value is StoredBuckets {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return [record.hourBucket, record.hourCount, record.dayBucket, record.dayCount]
    .every((entry) => typeof entry === "number" && Number.isSafeInteger(entry) && entry >= 0);
}

/**
 * One strongly consistent Durable Object per GitHub subject serializes quota
 * updates across all Worker isolates and locations that call this namespace.
 */
export class AccountQuotaDurableObject {
  private readonly storage: DurableObjectStorage;

  constructor(state: DurableObjectState, _env: OAuthEnv) {
    this.storage = state.storage;
  }

  private async handleApiKeyIndex(request: Request, path: string): Promise<Response> {
    if (path === "/api-keys/list" && request.method === "GET") {
      const stored = await this.storage.get<unknown>(API_KEYS_STORAGE_KEY);
      const keys = Array.isArray(stored)
        ? stored.filter((entry): entry is ApiKeyIndexEntry =>
          typeof entry === "object" && entry !== null &&
          typeof (entry as ApiKeyIndexEntry).id === "string" &&
          typeof (entry as ApiKeyIndexEntry).name === "string" &&
          typeof (entry as ApiKeyIndexEntry).prefix === "string" &&
          typeof (entry as ApiKeyIndexEntry).createdAt === "string" &&
          ((entry as ApiKeyIndexEntry).revokedAt === undefined ||
            typeof (entry as ApiKeyIndexEntry).revokedAt === "string"),
        )
        : [];
      return jsonResponse({ keys });
    }

    if (
      (path === "/api-keys/register" || path === "/api-keys/revoke") &&
      request.method === "POST"
    ) {
      let body: unknown;
      try {
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength > MAX_API_KEY_INDEX_BODY_BYTES) {
          return jsonResponse({ error: "request_too_large" }, 413);
        }
        body = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      } catch {
        return jsonResponse({ error: "invalid_request" }, 400);
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return jsonResponse({ error: "invalid_request" }, 400);
      }
      const value = body as Record<string, unknown>;

      if (path === "/api-keys/register") {
        const entry = value as Partial<ApiKeyIndexEntry>;
        if (
          typeof entry.id !== "string" || !/^[A-Za-z0-9_-]{16}$/.test(entry.id) ||
          typeof entry.name !== "string" || entry.name.length < 1 || entry.name.length > 40 ||
          typeof entry.prefix !== "string" || typeof entry.createdAt !== "string"
        ) return jsonResponse({ error: "invalid_request" }, 400);
        const id = entry.id;
        const name = entry.name;
        const prefix = entry.prefix;
        const createdAt = entry.createdAt;

        const result = await this.storage.transaction(async (transaction) => {
          const stored = await transaction.get<unknown>(API_KEYS_STORAGE_KEY);
          const keys = Array.isArray(stored)
            ? stored.filter((item): item is ApiKeyIndexEntry =>
              typeof item === "object" && item !== null &&
              typeof (item as ApiKeyIndexEntry).id === "string" &&
              typeof (item as ApiKeyIndexEntry).name === "string" &&
              typeof (item as ApiKeyIndexEntry).prefix === "string" &&
              typeof (item as ApiKeyIndexEntry).createdAt === "string" &&
              ((item as ApiKeyIndexEntry).revokedAt === undefined ||
                typeof (item as ApiKeyIndexEntry).revokedAt === "string"),
            )
            : [];
          if (keys.some((item) => item.id === id)) return "duplicate" as const;
          if (keys.filter((item) => !item.revokedAt).length >= MAX_API_KEYS_PER_ACCOUNT) {
            return "limit" as const;
          }
          const next: ApiKeyIndexEntry[] = [
            ...keys,
            {
              id,
              name,
              prefix,
              createdAt,
            },
          ].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
            .slice(-MAX_API_KEY_HISTORY_PER_ACCOUNT);
          await transaction.put(API_KEYS_STORAGE_KEY, next);
          return "created" as const;
        });
        if (result === "duplicate") return jsonResponse({ error: "key_id_conflict" }, 409);
        if (result === "limit") return jsonResponse({ error: "api_key_limit_reached" }, 429);
        return jsonResponse({ registered: true }, 201);
      }

      if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{16}$/.test(value.id)) {
        return jsonResponse({ error: "invalid_request" }, 400);
      }
      const revoked = await this.storage.transaction(async (transaction) => {
        const stored = await transaction.get<unknown>(API_KEYS_STORAGE_KEY);
        const keys = Array.isArray(stored)
          ? stored.filter((item): item is ApiKeyIndexEntry =>
            typeof item === "object" && item !== null &&
            typeof (item as ApiKeyIndexEntry).id === "string" &&
            typeof (item as ApiKeyIndexEntry).name === "string" &&
            typeof (item as ApiKeyIndexEntry).prefix === "string" &&
            typeof (item as ApiKeyIndexEntry).createdAt === "string" &&
            ((item as ApiKeyIndexEntry).revokedAt === undefined ||
              typeof (item as ApiKeyIndexEntry).revokedAt === "string"),
          )
          : [];
        const index = keys.findIndex((item) => item.id === value.id);
        if (index < 0) return false;
        if (!keys[index]?.revokedAt) {
          keys[index] = { ...keys[index]!, revokedAt: new Date().toISOString() };
          await transaction.put(API_KEYS_STORAGE_KEY, keys);
        }
        return true;
      });
      return revoked
        ? jsonResponse({ revoked: true })
        : jsonResponse({ error: "not_found" }, 404);
    }

    return jsonResponse({ error: "not_found" }, 404);
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api-keys/")) return this.handleApiKeyIndex(request, path);
    if (request.method !== "POST" || path !== "/consume") {
      return jsonResponse({ error: "not_found" }, 404);
    }

    let body: unknown;
    try {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.byteLength > MAX_QUOTA_REQUEST_BYTES) {
        return jsonResponse({ error: "request_too_large" }, 413);
      }
      body = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      return jsonResponse({ error: "invalid_request" }, 400);
    }
    const limits = readLimits(body);
    if (!limits) return jsonResponse({ error: "invalid_request" }, 400);

    const result = await this.storage.transaction(async (transaction) => {
      const stored = await transaction.get<unknown>(STORAGE_KEY);
      const now = Date.now();
      const hourBucket = Math.floor(now / HOUR_MS);
      const dayBucket = Math.floor(now / UTC_DAY_MS);
      const previous = validStoredBuckets(stored) ? stored : undefined;
      const hourCount = previous?.hourBucket === hourBucket ? previous.hourCount : 0;
      const dayCount = previous?.dayBucket === dayBucket ? previous.dayCount : 0;
      const exceeded: QuotaResult["exceeded"] = [];
      if (hourCount >= limits.perHour) exceeded.push("hour");
      if (dayCount >= limits.perUtcDay) exceeded.push("utcDay");
      const nextHourCount = hourCount + (exceeded.length === 0 ? 1 : 0);
      const nextDayCount = dayCount + (exceeded.length === 0 ? 1 : 0);
      const resetAt = {
        hour: (hourBucket + 1) * HOUR_MS,
        utcDay: (dayBucket + 1) * UTC_DAY_MS,
      };
      const quotaResult: QuotaResult = {
        allowed: exceeded.length === 0,
        limits,
        remaining: {
          perHour: Math.max(0, limits.perHour - nextHourCount),
          perUtcDay: Math.max(0, limits.perUtcDay - nextDayCount),
        },
        resetAt,
        exceeded,
      };

      if (quotaResult.allowed) {
        await transaction.put<StoredBuckets>(STORAGE_KEY, {
          hourBucket,
          hourCount: nextHourCount,
          dayBucket,
          dayCount: nextDayCount,
        });
      }
      return quotaResult;
    });

    if (!result.allowed) {
      const now = Date.now();
      const nextAllowedAt = Math.max(
        ...result.exceeded.map((window) =>
          window === "hour" ? result.resetAt.hour : result.resetAt.utcDay,
        ),
      );
      const retryAfterSeconds = Math.max(1, Math.ceil((nextAllowedAt - now) / 1_000));
      return jsonResponse(
        {
          error: "rate_limit_exceeded",
          error_description: "The authenticated GitHub account has reached its profile lookup request quota.",
          limits: result.limits,
          remaining: result.remaining,
          exceeded: result.exceeded,
          resetAt: {
            hour: new Date(result.resetAt.hour).toISOString(),
            utcDay: new Date(result.resetAt.utcDay).toISOString(),
          },
          retryAfterSeconds,
        },
        429,
        rateLimitHeaders(result, retryAfterSeconds),
      );
    }

    return jsonResponse(
      { allowed: true, limits: result.limits, remaining: result.remaining },
      200,
      rateLimitHeaders(result),
    );
  }
}

function quotaUnavailableResponse(): Response {
  return jsonResponse(
    {
      error: "rate_limit_unavailable",
      error_description: "Account request quota could not be verified. Try again later.",
    },
    503,
    { "Retry-After": "5" },
  );
}

/** Returns null when allowed, or a safe HTTP response when blocked. */
export async function enforceAccountRequestQuota(
  env: RequestQuotaEnvironment,
  githubSubject: string,
): Promise<Response | null> {
  if (!githubSubject || githubSubject.length > 256) return quotaUnavailableResponse();

  try {
    const limits = getRequestQuotaLimits(env);
    const stub = env.ACCOUNT_QUOTA.getByName(githubSubject);
    const response = await stub.fetch(
      new Request("https://account-quota.internal/consume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(limits),
      }),
    );
    if (response.status === 200) return null;
    if (response.status === 429) return response;
    await response.body?.cancel().catch(() => undefined);
    return quotaUnavailableResponse();
  } catch {
    // Fail closed: an unavailable shared counter must never silently bypass quota.
    return quotaUnavailableResponse();
  }
}
