import type { OAuthResourceAuth } from "@cloudflare/workers-oauth-provider";
import {
  MAX_API_KEYS_PER_ACCOUNT,
  type ApiKeyIndexEntry,
} from "./account-quota";
import {
  enforceRequestBodyLimit,
  MAX_MCP_REQUEST_BODY_BYTES,
} from "./request-limits";
import type { OAuthEnv } from "./oauth-types";

const API_KEY_PREFIX = "duo_live_";
const API_KEY_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;
const API_KEY_PATTERN = /^duo_live_([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43})$/;
const RECORD_STORAGE_KEY = "api-key-record-v1";
const MAX_INTERNAL_BODY_BYTES = 4 * 1024;
const API_KEY_MANAGEMENT_PATH = "/mcp/v1/api-keys";

export type ApiKeyRecord = ApiKeyIndexEntry & {
  ownerId: string;
  tokenHash: string;
  active: boolean;
};

export type ApiKeyListEntry = ApiKeyIndexEntry & {
  active: boolean;
};

type ApiKeyIndexPayload = {
  keys: ApiKeyListEntry[];
};

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomTokenBytes(size: number): string {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: string, right: string): boolean {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

async function readInternalJson(request: Request): Promise<JsonObject | null> {
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_INTERNAL_BODY_BYTES) return null;
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function validOwnerId(value: unknown): value is string {
  return typeof value === "string" && /^github-\d{1,24}$/.test(value);
}

function validApiKeyRecord(value: unknown): value is ApiKeyRecord {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && API_KEY_ID_PATTERN.test(value.id) &&
    validOwnerId(value.ownerId) && typeof value.tokenHash === "string" &&
    /^[a-f0-9]{64}$/.test(value.tokenHash) && typeof value.name === "string" &&
    typeof value.prefix === "string" && typeof value.createdAt === "string" &&
    typeof value.active === "boolean";
}

/** A per-key Durable Object stores only the token hash and non-secret metadata. */
export class ApiKeyRecordDurableObject {
  private readonly storage: DurableObjectStorage;

  constructor(state: DurableObjectState, _env: OAuthEnv) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method !== "POST") return jsonResponse({ error: "not_found" }, 404);
    const body = await readInternalJson(request);
    if (!body) return jsonResponse({ error: "invalid_request" }, 400);

    if (path === "/create") {
      if (!validApiKeyRecord(body)) return jsonResponse({ error: "invalid_request" }, 400);
      const created = await this.storage.transaction(async (transaction) => {
        const existing = await transaction.get<unknown>(RECORD_STORAGE_KEY);
        if (existing !== undefined) return false;
        await transaction.put<ApiKeyRecord>(RECORD_STORAGE_KEY, body);
        return true;
      });
      return created
        ? jsonResponse({ created: true }, 201)
        : jsonResponse({ error: "key_id_conflict" }, 409);
    }

    if (path === "/verify") {
      const tokenHash = body.tokenHash;
      if (typeof tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(tokenHash)) {
        return jsonResponse({ error: "invalid_request" }, 400);
      }
      const record = await this.storage.get<unknown>(RECORD_STORAGE_KEY);
      if (
        !validApiKeyRecord(record) ||
        !record.active ||
        !constantTimeEqual(record.tokenHash, tokenHash)
      ) {
        return jsonResponse({ error: "invalid_api_key" }, 401);
      }
      return jsonResponse({ valid: true, ownerId: record.ownerId });
    }

    if (path === "/metadata" || path === "/revoke") {
      const ownerId = body.ownerId;
      if (!validOwnerId(ownerId)) return jsonResponse({ error: "invalid_request" }, 400);
      const result = await this.storage.transaction(async (transaction) => {
        const stored = await transaction.get<unknown>(RECORD_STORAGE_KEY);
        if (!validApiKeyRecord(stored) || stored.ownerId !== ownerId) return null;
        if (path === "/revoke" && stored.active) {
          const revoked: ApiKeyRecord = {
            ...stored,
            active: false,
            revokedAt: new Date().toISOString(),
          };
          await transaction.put<ApiKeyRecord>(RECORD_STORAGE_KEY, revoked);
          return revoked;
        }
        return stored;
      });
      if (!result) return jsonResponse({ error: "not_found" }, 404);
      return jsonResponse({
        id: result.id,
        name: result.name,
        prefix: result.prefix,
        createdAt: result.createdAt,
        active: result.active,
        ...(result.revokedAt ? { revokedAt: result.revokedAt } : {}),
      });
    }

    return jsonResponse({ error: "not_found" }, 404);
  }
}

export class ApiKeyServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function callObject(
  stub: DurableObjectStub,
  path: string,
  payload?: unknown,
): Promise<Response> {
  return stub.fetch(`https://api-key.internal${path}`, {
    method: payload === undefined ? "GET" : "POST",
    ...(payload === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  });
}

async function responseJson(response: Response): Promise<JsonObject> {
  try {
    const value = await response.json() as unknown;
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function safeServiceError(response: Response, value: JsonObject): ApiKeyServiceError {
  const code = typeof value.error === "string" ? value.error : "api_key_storage_error";
  const message = code === "api_key_limit_reached"
    ? `An account can have at most ${MAX_API_KEYS_PER_ACCOUNT} active API keys.`
    : code === "not_found"
      ? "The API key was not found for this account."
      : "The API key operation could not be completed.";
  return new ApiKeyServiceError(response.status, code, message);
}

function accountStub(env: OAuthEnv, ownerId: string): DurableObjectStub {
  return env.ACCOUNT_QUOTA.getByName(ownerId);
}

function keyStub(env: OAuthEnv, id: string): DurableObjectStub {
  return env.API_KEY_STORE.getByName(id);
}

function metadataFrom(value: unknown): ApiKeyIndexEntry | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" || !API_KEY_ID_PATTERN.test(value.id) ||
    typeof value.name !== "string" || typeof value.prefix !== "string" ||
    typeof value.createdAt !== "string"
  ) return null;
  return {
    id: value.id,
    name: value.name,
    prefix: value.prefix,
    createdAt: value.createdAt,
    ...(typeof value.revokedAt === "string" ? { revokedAt: value.revokedAt } : {}),
  };
}

export async function createApiKey(
  env: OAuthEnv,
  ownerId: string,
  name: string,
): Promise<JsonObject> {
  const normalizedName = name.trim();
  if (!validOwnerId(ownerId) || !normalizedName || normalizedName.length > 40) {
    throw new ApiKeyServiceError(400, "invalid_request", "Provide an API key name of 1–40 characters.");
  }

  const id = randomTokenBytes(12);
  const secret = randomTokenBytes(32);
  const apiKey = `${API_KEY_PREFIX}${id}.${secret}`;
  const createdAt = new Date().toISOString();
  const metadata: ApiKeyIndexEntry = {
    id,
    name: normalizedName,
    prefix: `${API_KEY_PREFIX}${id.slice(0, 6)}…`,
    createdAt,
  };
  const record: ApiKeyRecord = {
    ...metadata,
    ownerId,
    tokenHash: await hashToken(apiKey),
    active: true,
  };

  const recordResponse = await callObject(keyStub(env, id), "/create", record);
  if (!recordResponse.ok) {
    const body = await responseJson(recordResponse);
    throw safeServiceError(recordResponse, body);
  }

  const indexResponse = await callObject(
    accountStub(env, ownerId),
    "/api-keys/register",
    metadata,
  );
  if (!indexResponse.ok) {
    await callObject(keyStub(env, id), "/revoke", { ownerId }).catch(() => undefined);
    throw safeServiceError(indexResponse, await responseJson(indexResponse));
  }

  return { ...metadata, apiKey };
}

export async function listApiKeys(
  env: OAuthEnv,
  ownerId: string,
): Promise<ApiKeyIndexPayload> {
  if (!validOwnerId(ownerId)) {
    throw new ApiKeyServiceError(400, "invalid_subject", "The account could not be identified.");
  }
  const indexResponse = await callObject(accountStub(env, ownerId), "/api-keys/list");
  if (!indexResponse.ok) {
    throw safeServiceError(indexResponse, await responseJson(indexResponse));
  }
  const value = await responseJson(indexResponse);
  const entries = Array.isArray(value.keys)
    ? value.keys.map(metadataFrom).filter((entry): entry is ApiKeyIndexEntry => entry !== null)
    : [];
  const keys: ApiKeyListEntry[] = await Promise.all(entries.map(async (entry) => {
    try {
      const response = await callObject(keyStub(env, entry.id), "/metadata", { ownerId });
      if (!response.ok) return { ...entry, active: false };
      const stored = await responseJson(response);
      return {
        ...entry,
        active: stored.active === true,
        ...(typeof stored.revokedAt === "string" ? { revokedAt: stored.revokedAt } : {}),
      };
    } catch {
      return { ...entry, active: false };
    }
  }));
  return { keys };
}

export async function revokeApiKey(
  env: OAuthEnv,
  ownerId: string,
  id: string,
): Promise<{ id: string; revoked: true }> {
  if (!validOwnerId(ownerId) || !API_KEY_ID_PATTERN.test(id)) {
    throw new ApiKeyServiceError(404, "not_found", "The API key was not found for this account.");
  }
  const revokeResponse = await callObject(keyStub(env, id), "/revoke", { ownerId });
  if (!revokeResponse.ok) {
    throw safeServiceError(revokeResponse, await responseJson(revokeResponse));
  }
  const indexResponse = await callObject(
    accountStub(env, ownerId),
    "/api-keys/revoke",
    { id },
  );
  if (!indexResponse.ok) {
    // The key record is already revoked; metadata checks will show it as inactive.
    await responseJson(indexResponse);
  }
  return { id, revoked: true };
}

export async function authenticateApiKey(
  env: OAuthEnv,
  authorization: string | null,
): Promise<string | null> {
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const token = match[1];
  if (!token) return null;
  const parsed = token.match(API_KEY_PATTERN);
  if (!parsed) return null;
  const [, id] = parsed;
  if (!id) return null;
  const response = await callObject(keyStub(env, id), "/verify", {
    tokenHash: await hashToken(token),
  });
  if (!response.ok) return null;
  const payload = await responseJson(response);
  return validOwnerId(payload.ownerId) && payload.valid === true
    ? payload.ownerId
    : null;
}

export async function handleApiKeyManagement(
  request: Request,
  env: OAuthEnv,
  auth: OAuthResourceAuth,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const ownerId = auth.userId;
  if (!ownerId) {
    return jsonResponse({ error: { code: "subject_unavailable", message: "The authenticated account could not be identified." } }, 503);
  }
  try {
    if (path === API_KEY_MANAGEMENT_PATH && request.method === "GET") {
      return jsonResponse(await listApiKeys(env, ownerId));
    }
    if (path === API_KEY_MANAGEMENT_PATH && request.method === "POST") {
      if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json")) {
        return jsonResponse({ error: { code: "unsupported_media_type", message: "Send a JSON request body." } }, 415);
      }
      const bounded = await enforceRequestBodyLimit(request, MAX_MCP_REQUEST_BODY_BYTES);
      if (bounded.response) return bounded.response;
      let body: unknown;
      try {
        body = await bounded.request.json() as unknown;
      } catch {
        return jsonResponse({ error: { code: "invalid_json", message: "Request body must be valid JSON." } }, 400);
      }
      if (!isRecord(body) || typeof body.name !== "string") {
        return jsonResponse({ error: { code: "invalid_request", message: "Provide a key name." } }, 400);
      }
      const name = body.name.trim();
      if (!name || name.length > 40) {
        return jsonResponse({ error: { code: "invalid_request", message: "Provide an API key name of 1–40 characters." } }, 400);
      }
      const result = await createApiKey(env, ownerId, name);
      return jsonResponse(result, 201);
    }
    const match = path.match(/^\/mcp\/v1\/api-keys\/([A-Za-z0-9_-]{16})$/);
    if (match && request.method === "DELETE") {
      const id = match[1];
      if (!id) return jsonResponse({ error: { code: "not_found", message: "The API key was not found for this account." } }, 404);
      return jsonResponse(await revokeApiKey(env, ownerId, id));
    }
    if (path === API_KEY_MANAGEMENT_PATH || path.startsWith(`${API_KEY_MANAGEMENT_PATH}/`)) {
      return jsonResponse({ error: { code: "method_not_allowed", message: "Method not allowed for this route." } }, 405);
    }
    return jsonResponse({ error: { code: "not_found", message: "Route not found." } }, 404);
  } catch (error) {
    if (error instanceof ApiKeyServiceError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status);
    }
    return jsonResponse({ error: { code: "api_key_storage_error", message: "API key storage is unavailable." } }, 503);
  }
}
