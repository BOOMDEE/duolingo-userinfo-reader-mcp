import { describe, expect, it } from "vitest";
// The repository intentionally does not include @types/node; Vitest still executes these built-ins.
// @ts-expect-error Node built-in typings are not part of this browser/Worker project.
import { readFileSync } from "node:fs";
// @ts-expect-error Node built-in typings are not part of this browser/Worker project.
import { resolve } from "node:path";

const source = readFileSync(
  resolve(process.cwd(), "docs/.vitepress/theme/components/ApiPlayground.vue"),
  "utf8",
);

function functionBody(name: string, nextName: string): string {
  const start = source.indexOf(`function ${name}`);
  const end = source.indexOf(`function ${nextName}`, start + 1);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("Playground optional VoidID authentication compatibility", () => {
  it("keeps VoidID transaction storage separate from the existing GitHub session", () => {
    expect(source).toContain('const TOKEN_KEY = "duo.oauth.access_token";');
    expect(source).toContain('const VOIDID_STATE_KEY = "duo.voidid.state";');
    expect(source).toContain('const VOIDID_VERIFIER_KEY = "duo.voidid.verifier";');
    expect(source).toContain('const VOIDID_NONCE_KEY = "duo.voidid.nonce";');
    expect(source).toContain('const VOIDID_REDIRECT_KEY = "duo.voidid.redirect";');
    expect(source).not.toContain('sessionStorage.clear()');

    const connectVoidId = functionBody("connectVoidId", "connectGitHub");
    expect(connectVoidId).not.toContain("TOKEN_KEY");
    expect(connectVoidId).not.toContain("removeItem");
    expect(connectVoidId).toContain("sessionStorage.setItem(VOIDID_STATE_KEY");
    expect(connectVoidId).toContain("sessionStorage.setItem(VOIDID_VERIFIER_KEY");
    expect(connectVoidId).toContain("sessionStorage.setItem(VOIDID_NONCE_KEY");
    expect(connectVoidId).toContain('scope: "openid profile email"');
    expect(connectVoidId).not.toContain("mcp:read");
    expect(connectVoidId).not.toContain("KEY_API");
    expect(connectVoidId).not.toContain("RESOURCE");
  });

  it("shows VoidID only after configured runtime readiness and keeps GitHub available", () => {
    expect(source).toContain("const isVoidIdAvailable = ref(false);");
    const refresh = functionBody("refreshVoidIdReadiness", "connectVoidId");
    expect(refresh).toContain("if (!isVoidIdConfigured.value || typeof window === \"undefined\")");
    expect(refresh).toContain("await readVoidIdReadiness()");
    expect(refresh).toContain("isVoidIdAvailable.value = false");
    const template = source.slice(source.indexOf("<template>"));
    expect(template).toContain('v-if="isVoidIdConfigured && isVoidIdAvailable && !voididIdentity"');
    expect(template).toContain('v-if="isVoidIdConfigured && isVoidIdAvailable && voididIdentity" class="identity"');
    expect(template).toContain('v-if="isVoidIdConfigured && isVoidIdAvailable && voididIdentity" class="status voidid-status"');
    expect(template).toContain('v-if="!isLoggedIn"');
    expect(template).toContain("继续使用 GitHub");
    expect(source).toContain("VOIDID_READINESS_INTERVAL_MS = 60_000");
    expect(source).toContain("window.setInterval");
    expect(source).toContain("onBeforeUnmount");
  });

  it("keeps VoidID identities separate from GitHub sessions and never matches users by email", () => {
    const callback = functionBody("handleVoidIdCallback", "handleCallback");
    const connectVoidId = functionBody("connectVoidId", "connectGitHub");
    expect(source).toContain("const isLoggedIn = computed(() => Boolean(accessToken.value));");
    expect(callback).toContain("voididIdentity.value = { name:");
    expect(callback).toContain("sub: profile.sub");
    expect(callback).toContain("fetch(VOIDID_CALLBACK_PROXY_URL");
    expect(callback).not.toContain("metadata.token_endpoint");
    expect(callback).not.toContain("metadata.userinfo_endpoint");
    expect(callback).not.toContain("verifyVoidIdIdToken");
    expect(callback).not.toContain("accessToken.value =");
    expect(callback).not.toContain("TOKEN_KEY");
    expect(connectVoidId).not.toContain("accessToken");
    expect(connectVoidId).not.toContain("TOKEN_KEY");
  });

  it("preserves the GitHub token on VoidID state, provider, PKCE, userinfo, or cancellation failures", () => {
    const callback = functionBody("handleVoidIdCallback", "handleCallback");
    expect(callback).toContain("if ((!code && !callbackError) || !state || !sessionStorage.getItem(VOIDID_STATE_KEY)) return false;");
    expect(callback).toContain('const callbackError = params.get("error");');
    expect(callback).toContain("VoidID 授权已取消");
    expect(callback).toContain("if (state !== expectedState || !verifier || !nonce");
    expect(callback).toContain("code_verifier: verifier");
    expect(callback).toContain("if (!response.ok || !profile || typeof profile.sub !== \"string\")");
    expect(callback).toContain("fetch(VOIDID_CALLBACK_PROXY_URL");
    expect(callback).not.toContain("userinfo_endpoint");
    expect(callback).not.toContain("token_endpoint");
    expect(callback).toContain("setError(e instanceof Error ? `VoidID 登录失败，仍可使用 GitHub：${e.message}`");
    expect(callback).not.toContain("TOKEN_KEY");
    expect(callback).not.toContain("accessToken.value = \"\"");
    expect(callback).not.toContain("sessionStorage.clear");
    expect(callback).toContain("[VOIDID_STATE_KEY, VOIDID_VERIFIER_KEY, VOIDID_NONCE_KEY, VOIDID_REDIRECT_KEY].forEach");

    const mounted = source.slice(source.indexOf("onMounted("));
    expect(mounted).toContain('params.get("code") || params.get("error")');
    expect(mounted).toContain("if (!(await handleVoidIdCallback())) await handleCallback();");
    expect(mounted).not.toContain("logout()");
  });

  it("clears only VoidID one-time transaction values after success and keeps legacy GitHub OAuth usable", () => {
    const callback = functionBody("handleVoidIdCallback", "handleCallback");
    const cleanup = callback.slice(callback.indexOf("[VOIDID_STATE_KEY"));
    expect(cleanup).toContain("VOIDID_STATE_KEY");
    expect(cleanup).toContain("VOIDID_VERIFIER_KEY");
    expect(cleanup).toContain("VOIDID_NONCE_KEY");
    expect(cleanup).toContain("VOIDID_REDIRECT_KEY");
    expect(cleanup).not.toContain("TOKEN_KEY");
    expect(cleanup).not.toContain("[STATE_KEY");
    expect(cleanup).not.toContain("[VERIFIER_KEY");
    expect(cleanup).not.toContain("duo.oauth.client_id");

    const template = source.slice(source.indexOf("<template>"));
    expect(template).toContain('v-if="!isLoggedIn"');
    expect(template).toContain("继续使用 GitHub");
    expect(source).toContain("async function connectGitHub()");
    expect(source).toContain("async function handleCallback()");
  });

  it("documents the explicit user logout boundary rather than treating OIDC as logout", () => {
    const mounted = source.slice(source.indexOf("onMounted("));
    const logout = source.slice(source.indexOf("function logout"), source.indexOf("async function copyKey"));
    expect(mounted).not.toContain("logout()");
    expect(logout).toContain("TOKEN_KEY");
    expect(logout).toContain("voididIdentity.value = null");
    expect(source).toContain('@click="logout"');
  });
});
