import {
  AuthorizationError,
  CimdFetchError,
  OAuthProvider,
  authorizationErrorRedirect,
  getOAuthApi,
  insufficientScope,
  type OAuthProviderOptions,
  type OAuthResourceContext,
} from "@cloudflare/workers-oauth-provider";
import {
  GITHUB_REQUIRED_SCOPE,
  handleOAuthRoute,
} from "./oauth-routes";
import { handleApiKeyManagement } from "./api-keys";
import { enforceAccountRequestQuota } from "./account-quota";
import { enforceRequestBodyLimit, MAX_MCP_REQUEST_BODY_BYTES } from "./request-limits";
import { handleRestApiRequest } from "./rest-api";
import type { OAuthEnv } from "./oauth-types";
import { handleVoidIdReadiness, VOIDID_READINESS_PATH } from "./voidid-readiness";
import { handleVoidIdCallback, VOIDID_CALLBACK_PATH } from "./voidid-oidc-proxy";

export const OAUTH_ISSUER_URL = "https://mcp.duoinfo.boomdee.dpdns.org";
export const MCP_RESOURCE_URL = `${OAUTH_ISSUER_URL}/mcp`;

type FetchHandler = {
  fetch(request: Request, env: OAuthEnv, ctx: ExecutionContext): Response | Promise<Response>;
};

export function createOAuthProvider(
  protectedMcpHandler: FetchHandler,
): OAuthProvider<OAuthEnv> {
  const apiHandler: FetchHandler = {
    async fetch(request, env, ctx) {
      const auth = (ctx as OAuthResourceContext<unknown>).auth;
      if (!auth) {
        return Response.json(
          { error: "invalid_token", error_description: "Authentication is required." },
          {
            status: 401,
            headers: {
              "Cache-Control": "no-store",
              "WWW-Authenticate": 'Bearer error="invalid_token"',
            },
          },
        );
      }
      if (!auth.scope.includes(GITHUB_REQUIRED_SCOPE)) {
        return insufficientScope(auth, [GITHUB_REQUIRED_SCOPE]);
      }

      if (!auth.userId) {
        return Response.json(
          {
            error: "rate_limit_unavailable",
            error_description: "The authenticated account could not be identified for quota enforcement.",
          },
          {
            status: 503,
            headers: {
              "Cache-Control": "no-store",
              "Retry-After": "5",
            },
          },
        );
      }
      const quotaResponse = await enforceAccountRequestQuota(env, auth.userId);
      if (quotaResponse) return quotaResponse;

      const bounded = await enforceRequestBodyLimit(
        request,
        MAX_MCP_REQUEST_BODY_BYTES,
      );
      if (bounded.response) return bounded.response;
      return protectedMcpHandler.fetch(bounded.request, env, ctx);
    },
  };

  const apiKeyManagementHandler: FetchHandler = {
    async fetch(request, env, ctx) {
      const auth = (ctx as OAuthResourceContext<unknown>).auth;
      if (!auth) {
        return Response.json(
          { error: "invalid_token", error_description: "Authentication is required." },
          {
            status: 401,
            headers: {
              "Cache-Control": "no-store",
              "WWW-Authenticate": 'Bearer error="invalid_token"',
            },
          },
        );
      }
      if (!auth.scope.includes(GITHUB_REQUIRED_SCOPE)) {
        return insufficientScope(auth, [GITHUB_REQUIRED_SCOPE]);
      }
      return handleApiKeyManagement(request, env, auth);
    },
  };

  let providerOptions: OAuthProviderOptions<OAuthEnv>;
  const defaultHandler: ExportedHandler<OAuthEnv> = {
    async fetch(request, env) {
      const pathname = new URL(request.url).pathname;
      if (pathname === VOIDID_READINESS_PATH) {
        return handleVoidIdReadiness(request);
      }
      if (pathname === VOIDID_CALLBACK_PATH) {
        return handleVoidIdCallback(request);
      }
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        return handleRestApiRequest(request, env);
      }
      try {
        const oauth = getOAuthApi(providerOptions, env);
        return await handleOAuthRoute(
          request,
          env,
          oauth,
          {
            isAuthorizationError: (error): error is AuthorizationError =>
              error instanceof AuthorizationError,
            isCimdFetchError: (error): error is CimdFetchError =>
              error instanceof CimdFetchError,
            authorizationErrorRedirect,
          },
        );
      } catch {
        return Response.json(
          { error: "oauth_server_error", error_description: "The authorization request could not be completed." },
          { status: 500, headers: { "Cache-Control": "no-store" } },
        );
      }
    },
  };

  providerOptions = {
    apiHandlers: {
      "/mcp": apiHandler,
      "/mcp/v1/api-keys": apiKeyManagementHandler,
    },
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: [GITHUB_REQUIRED_SCOPE],
    requiredScopes: [GITHUB_REQUIRED_SCOPE],
    accessTokenTTL: 60 * 60,
    refreshTokenTTL: 7 * 24 * 60 * 60,
    clientRegistrationTTL: 90 * 24 * 60 * 60,
    clientIdMetadataDocumentEnabled: true,
    resourceMetadata: {
      resource: MCP_RESOURCE_URL,
      authorization_servers: [OAUTH_ISSUER_URL],
      resource_name: "Duolingo Userinfo Reader MCP",
    },
  };

  return new OAuthProvider<OAuthEnv>(providerOptions);
}
