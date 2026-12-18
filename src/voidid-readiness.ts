import { checkVoidIdReadiness } from "./voidid-discovery";

export const VOIDID_READINESS_PATH = "/api/voidid-readiness";

const ALLOWED_ORIGINS = new Set([
  "https://docs.duoinfo.boomdee.dpdns.org",
  "https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

function responseHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Cache-Control": "no-store",
    Vary: "Origin",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function jsonError(status: number, message: string, headers: Headers): Response {
  headers.set("Allow", "GET, OPTIONS");
  return Response.json({ error: message }, { status, headers });
}

/** Public, fixed-target readiness proxy for the static Playground frontend. */
export async function handleVoidIdReadiness(
  request: Request,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const headers = responseHeaders(origin);

  if (url.pathname !== VOIDID_READINESS_PATH || url.search) {
    return jsonError(404, "Not found", headers);
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return jsonError(403, "Origin not allowed", new Headers({ "Cache-Control": "no-store", Vary: "Origin" }));
  }

  if (request.method === "OPTIONS") {
    if (request.headers.get("Access-Control-Request-Method") !== "GET") {
      return jsonError(405, "Method not allowed", headers);
    }
    const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") || "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (requestedHeaders.some((value) => value !== "accept")) {
      return jsonError(403, "Header not allowed", headers);
    }
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Accept");
    headers.set("Access-Control-Max-Age", "600");
    return new Response(null, { status: 204, headers });
  }

  if (request.method !== "GET") return jsonError(405, "Method not allowed", headers);

  try {
    const discovery = await checkVoidIdReadiness(fetcher);
    return Response.json({ ready: true, discovery }, { headers });
  } catch {
    return Response.json({ ready: false }, { status: 503, headers });
  }
}
