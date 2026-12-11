import { z } from "zod";
import {
  authenticateApiKey,
} from "./api-keys";
import { enforceAccountRequestQuota } from "./account-quota";
import {
  lookupPublicProfile,
  lookupPublicProfiles,
  type UserLookupResult,
} from "./duolingo-api";
import { enforceRequestBodyLimit, MAX_MCP_REQUEST_BODY_BYTES } from "./request-limits";
import { usernameListSchema, usernameSchema } from "./user-input";
import type { OAuthEnv } from "./oauth-types";

const REST_API_PREFIX = "/api/v1";

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseHeaders(request: Request, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  return headers;
}

function jsonResponse(
  request: Request,
  data: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: responseHeaders(request, extraHeaders),
  });
}

function errorResponse(
  request: Request,
  status: number,
  code: string,
  message: string,
  extraHeaders?: HeadersInit,
): Response {
  return jsonResponse(request, { error: { code, message } }, status, extraHeaders);
}

function countResults(results: UserLookupResult[]) {
  return {
    found: results.filter((item) => item.status === "ok").length,
    notFound: results.filter((item) => item.status === "not_found").length,
    errors: results.filter((item) => item.status === "error").length,
  };
}

function openApiDocument(): JsonObject {
  return {
    openapi: "3.1.0",
    info: {
      title: "Duolingo Userinfo Reader REST API",
      version: "1.0.0",
      description: "Read explicitly supplied Duolingo usernames. Each response includes the allowlisted profile and complete parsed rawData. There is no fixed batch user-count ceiling; each request body is limited to 64 KiB and batch upstream calls are bounded by shared concurrency, time, and response-size limits.",
    },
    servers: [{ url: "https://mcp.duoinfo.boomdee.dpdns.org/api/v1" }],
    security: [{ ApiKeyBearer: [] }],
    components: {
      securitySchemes: {
        ApiKeyBearer: { type: "http", scheme: "bearer", bearerFormat: "Duolingo API key" },
      },
      schemas: {
        LookupResult: {
          type: "object",
          required: ["username", "status", "profile", "rawData"],
          properties: {
            username: { type: "string" },
            status: { type: "string", enum: ["ok", "not_found", "error"] },
            profile: { type: ["object", "null"] },
            rawData: { description: "Complete parsed upstream JSON; not redacted and may contain sensitive fields." },
            error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } },
          },
        },
        BatchResponse: {
          type: "object",
          required: ["requested", "counts", "results"],
          properties: {
            requested: { type: "integer" },
            counts: { type: "object", required: ["found", "notFound", "errors"], properties: { found: { type: "integer" }, notFound: { type: "integer" }, errors: { type: "integer" } } },
            results: { type: "array", items: { $ref: "#/components/schemas/LookupResult" } },
          },
        },
      },
    },
    paths: {
      "/users/{username}": {
        get: {
          summary: "Look up one username",
          parameters: [{ name: "username", in: "path", required: true, schema: { type: "string", maxLength: 50 } }],
          responses: { "200": { description: "Lookup result", content: { "application/json": { schema: { $ref: "#/components/schemas/LookupResult" } } } }, "400": { description: "Invalid username" }, "401": { description: "Missing or invalid API key" }, "429": { description: "Account request quota reached" } },
        },
      },
      "/users/batch": {
        post: {
          summary: "Look up a batch of usernames",
          requestBody: { required: true, description: "No fixed maximum number of usernames; constrained by the 64 KiB request limit and the shared batch time/response budgets.", content: { "application/json": { schema: { type: "object", required: ["usernames"], properties: { usernames: { type: "array", minItems: 1, items: { type: "string", maxLength: 50 } } } } } } },
          responses: { "200": { description: "Ordered lookup results with counts", content: { "application/json": { schema: { $ref: "#/components/schemas/BatchResponse" } } } }, "400": { description: "Invalid request" }, "401": { description: "Missing or invalid API key" }, "413": { description: "Request body exceeds 64 KiB" }, "429": { description: "Account request quota reached" } },
        },
      },
    },
  };
}

async function authenticate(
  request: Request,
  env: OAuthEnv,
): Promise<string | Response> {
  let ownerId: string | null;
  try {
    ownerId = await authenticateApiKey(env, request.headers.get("Authorization"));
  } catch {
    return errorResponse(request, 503, "api_key_store_unavailable", "API key verification is temporarily unavailable.", { "Retry-After": "5" });
  }
  if (!ownerId) {
    return errorResponse(
      request,
      401,
      "unauthorized",
      "A valid API key is required in the Authorization: Bearer header.",
      { "WWW-Authenticate": 'Bearer realm="duolingo-userinfo-api", error="invalid_token"' },
    );
  }
  const quotaResponse = await enforceAccountRequestQuota(env, ownerId);
  if (quotaResponse) return new Response(quotaResponse.body, {
    status: quotaResponse.status,
    statusText: quotaResponse.statusText,
    headers: responseHeaders(request, quotaResponse.headers),
  });
  return ownerId;
}

async function handleBatch(request: Request): Promise<Response> {
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json")) {
    return errorResponse(request, 415, "unsupported_media_type", "Send a JSON request body.");
  }
  const bounded = await enforceRequestBodyLimit(request, MAX_MCP_REQUEST_BODY_BYTES);
  if (bounded.response) {
    const body = await bounded.response.json().catch(() => ({}));
    return jsonResponse(request, body, bounded.response.status, bounded.response.headers);
  }

  let body: unknown;
  try {
    body = await bounded.request.json() as unknown;
  } catch {
    return errorResponse(request, 400, "invalid_json", "Request body must be valid JSON.");
  }
  if (!isRecord(body)) return errorResponse(request, 400, "invalid_request", "Request body must be a JSON object.");
  const parsed = z.object({ usernames: usernameListSchema }).safeParse(body);
  if (!parsed.success) {
    return errorResponse(request, 400, "invalid_request", parsed.error.issues[0]?.message ?? "Invalid username list.");
  }
  const usernames = parsed.data.usernames;
  const results = await lookupPublicProfiles(usernames);
  return jsonResponse(request, {
    requested: usernames.length,
    counts: countResults(results),
    results,
  });
}

export async function handleRestApiRequest(
  request: Request,
  env: OAuthEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "OPTIONS") {
    const headers = responseHeaders(request, { "Access-Control-Max-Age": "600" });
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    return new Response(null, { status: 204, headers });
  }

  if (path === `${REST_API_PREFIX}/openapi.json` && request.method === "GET") {
    return jsonResponse(request, openApiDocument());
  }

  const batchPath = `${REST_API_PREFIX}/users/batch`;
  const singleMatch = path.match(/^\/api\/v1\/users\/([^/]+)$/);
  if (path !== batchPath && !singleMatch) {
    return errorResponse(request, 404, "not_found", "Route not found.");
  }

  if (path === batchPath && request.method !== "POST") {
    return errorResponse(request, 405, "method_not_allowed", "Use POST for batch lookup.", { Allow: "POST, OPTIONS" });
  }
  if (singleMatch && path !== batchPath && request.method !== "GET") {
    return errorResponse(request, 405, "method_not_allowed", "Use GET for a single lookup.", { Allow: "GET, OPTIONS" });
  }

  const authenticated = await authenticate(request, env);
  if (authenticated instanceof Response) return authenticated;

  if (path === batchPath) return handleBatch(request);

  let username: string;
  try {
    username = decodeURIComponent(singleMatch![1]!);
  } catch {
    return errorResponse(request, 400, "invalid_username", "The username path segment is not valid URL encoding.");
  }
  const parsedUsername = usernameSchema.safeParse(username);
  if (!parsedUsername.success) {
    return errorResponse(request, 400, "invalid_username", parsedUsername.error.issues[0]?.message ?? "Invalid username.");
  }
  return jsonResponse(request, await lookupPublicProfile(parsedUsername.data));
}
