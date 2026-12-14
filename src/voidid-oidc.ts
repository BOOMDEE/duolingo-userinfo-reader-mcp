import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export type VoidIdDiscovery = {
  issuer: string;
  jwks_uri: string;
};

export type VerifiedVoidIdClaims = JWTPayload & {
  sub: string;
  nonce: string;
};

/**
 * Verify an OIDC ID token against the provider's discovery metadata.
 *
 * This deliberately verifies the JWS signature before trusting any claims;
 * decoding the JWT payload is not sufficient for authentication.
 */
export async function verifyVoidIdIdToken(
  idToken: unknown,
  discovery: VoidIdDiscovery,
  clientId: string,
  expectedNonce: string,
): Promise<VerifiedVoidIdClaims> {
  if (
    typeof idToken !== "string" || !idToken ||
    !discovery.issuer || !discovery.jwks_uri || !clientId || !expectedNonce
  ) {
    throw new Error("VoidID ID token 验证参数无效");
  }

  let jwks: ReturnType<typeof createRemoteJWKSet>;
  try {
    jwks = createRemoteJWKSet(new URL(discovery.jwks_uri));
  } catch {
    throw new Error("VoidID discovery 的 jwks_uri 无效");
  }

  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: discovery.issuer,
    audience: clientId,
  });

  if (payload.nonce !== expectedNonce) {
    throw new Error("VoidID ID token nonce 校验失败");
  }
  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new Error("VoidID ID token 缺少 sub");
  }

  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (audiences.length > 1 && payload.azp !== clientId) {
    throw new Error("VoidID ID token azp 校验失败");
  }
  if (payload.azp !== undefined && payload.azp !== clientId) {
    throw new Error("VoidID ID token azp 校验失败");
  }

  return { ...payload, sub: payload.sub, nonce: expectedNonce };
}
