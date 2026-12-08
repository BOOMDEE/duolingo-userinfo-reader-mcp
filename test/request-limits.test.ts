import { describe, expect, it } from "vitest";
import {
  enforceRequestBodyLimit,
  MAX_MCP_REQUEST_BODY_BYTES,
  MAX_OAUTH_FORM_BODY_BYTES,
} from "../src/request-limits";

describe("enforceRequestBodyLimit", () => {
  it("preserves a POST body within the limit", async () => {
    const original = new Request("https://mcp.example/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize" }),
    });
    const result = await enforceRequestBodyLimit(original, MAX_MCP_REQUEST_BODY_BYTES);
    expect(result.response).toBeUndefined();
    expect(await result.request!.text()).toBe(
      JSON.stringify({ jsonrpc: "2.0", method: "initialize" }),
    );
  });

  it("rejects an oversized streamed MCP body with 413", async () => {
    const original = new Request("https://mcp.example/mcp", {
      method: "POST",
      body: "x".repeat(MAX_MCP_REQUEST_BODY_BYTES + 1),
    });
    const result = await enforceRequestBodyLimit(original, MAX_MCP_REQUEST_BODY_BYTES);
    expect(result.response?.status).toBe(413);
    expect(await result.response!.json()).toMatchObject({
      error: { code: "request_body_too_large" },
    });
  });

  it("rejects an oversized declared OAuth form body before parsing it", async () => {
    const original = new Request("https://mcp.example/authorize", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "content-length": String(MAX_OAUTH_FORM_BODY_BYTES + 1),
      },
      body: "decision=approve",
    });
    const result = await enforceRequestBodyLimit(original, MAX_OAUTH_FORM_BODY_BYTES);
    expect(result.response?.status).toBe(413);
  });

  it("does not inspect bodies on non-POST routes", async () => {
    const request = new Request("https://mcp.example/health");
    const result = await enforceRequestBodyLimit(request, MAX_MCP_REQUEST_BODY_BYTES);
    expect(result.request).toBe(request);
    expect(result.response).toBeUndefined();
  });
});
