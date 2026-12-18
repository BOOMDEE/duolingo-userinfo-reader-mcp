export const VOIDID_ALLOWED_ORIGINS = [
  "https://docs.duoinfo.boomdee.dpdns.org",
  "https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
] as const;

const allowedOrigins = new Set<string>(VOIDID_ALLOWED_ORIGINS);

export function isAllowedVoidIdOrigin(origin: string | null): boolean {
  return origin !== null && allowedOrigins.has(origin);
}

export function voidIdCorsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Cache-Control": "no-store",
    Vary: "Origin",
  });
  if (origin !== null && isAllowedVoidIdOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

export function handleVoidIdPreflight(
  request: Request,
  allowedMethod: "GET" | "POST",
  allowedHeaders: readonly string[],
): Response {
  const origin = request.headers.get("Origin");
  const headers = voidIdCorsHeaders(origin);
  headers.set("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
  if (origin && !isAllowedVoidIdOrigin(origin)) {
    return Response.json({ error: "Origin not allowed" }, { status: 403, headers });
  }
  if (request.headers.get("Access-Control-Request-Method") !== allowedMethod) {
    headers.set("Allow", `${allowedMethod}, OPTIONS`);
    return Response.json({ error: "Method not allowed" }, { status: 405, headers });
  }
  const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const allowed = new Set(allowedHeaders.map((value) => value.toLowerCase()));
  if (requestedHeaders.some((value) => !allowed.has(value))) {
    return Response.json({ error: "Header not allowed" }, { status: 403, headers });
  }
  headers.set("Access-Control-Allow-Methods", `${allowedMethod}, OPTIONS`);
  if (allowedHeaders.length) {
    headers.set("Access-Control-Allow-Headers", allowedHeaders.join(", "));
  }
  headers.set("Access-Control-Max-Age", "600");
  return new Response(null, { status: 204, headers });
}
