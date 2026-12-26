import { checkVoidIdReadiness } from "./voidid-discovery";
import { handleVoidIdPreflight, isAllowedVoidIdOrigin, voidIdCorsHeaders } from "./voidid-cors";

export const VOIDID_READINESS_PATH = "/api/voidid-readiness";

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
  const headers = voidIdCorsHeaders(origin);

  if (url.pathname !== VOIDID_READINESS_PATH || url.search) {
    return jsonError(404, "Not found", headers);
  }
  if (origin && !isAllowedVoidIdOrigin(origin)) {
    return jsonError(403, "Origin not allowed", voidIdCorsHeaders(null));
  }

  if (request.method === "OPTIONS") {
    return handleVoidIdPreflight(request, "GET", ["Accept"]);
  }

  if (request.method !== "GET") return jsonError(405, "Method not allowed", headers);

  try {
    const discovery = await checkVoidIdReadiness(fetcher);
    return Response.json({ ready: true, discovery }, { headers });
  } catch {
    return Response.json({ ready: false }, { status: 503, headers });
  }
}
