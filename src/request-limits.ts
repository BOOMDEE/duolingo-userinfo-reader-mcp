export const MAX_MCP_REQUEST_BODY_BYTES = 64 * 1024;
export const MAX_OAUTH_FORM_BODY_BYTES = 8 * 1024;

type LimitedRequestResult =
  | { request: Request; response?: never }
  | { request?: never; response: Response };

function tooLargeResponse(limit: number): Response {
  return Response.json(
    {
      error: {
        code: "request_body_too_large",
        message: `Request body exceeds the ${limit}-byte safety limit.`,
      },
    },
    {
      status: 413,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

/**
 * Bound request-body memory before passing JSON-RPC or form data to a parser.
 * Content-Length is only an early rejection hint; streamed bytes are counted too.
 */
export async function enforceRequestBodyLimit(
  request: Request,
  limitBytes: number,
): Promise<LimitedRequestResult> {
  if (request.method !== "POST" || !request.body) return { request };

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > limitBytes) {
      await request.body?.cancel().catch(() => undefined);
      return { response: tooLargeResponse(limitBytes) };
    }
  }

  const body = request.body;
  if (!body) return { request };

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limitBytes) {
        await reader.cancel().catch(() => undefined);
        return { response: tooLargeResponse(limitBytes) };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  return { request: new Request(request, { body: bytes, headers }) };
}
