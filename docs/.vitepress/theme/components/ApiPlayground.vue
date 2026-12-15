<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import ThreeUiDotBorderButton from "./ThreeUiDotBorderButton.vue";
import { verifyVoidIdIdToken } from "../../../../src/voidid-oidc";

type KeyMeta = { id: string; name: string; prefix?: string; createdAt?: string };
type JsonValue = unknown;

const RESOURCE = "https://mcp.duoinfo.boomdee.dpdns.org/mcp";
const API_BASE = "https://mcp.duoinfo.boomdee.dpdns.org/api/v1";
const KEY_API = "https://mcp.duoinfo.boomdee.dpdns.org/mcp/v1/api-keys";
const RESOURCE_METADATA = "https://mcp.duoinfo.boomdee.dpdns.org/.well-known/oauth-protected-resource/mcp";
const REDIRECT_KEY = "duo.oauth.redirect";
const STATE_KEY = "duo.oauth.state";
const VERIFIER_KEY = "duo.oauth.verifier";
const TOKEN_KEY = "duo.oauth.access_token";
const VOIDID_ISSUER = "https://account.boomdee.dpdns.org/api/auth";
const VOIDID_STATE_KEY = "duo.voidid.state";
const VOIDID_VERIFIER_KEY = "duo.voidid.verifier";
const VOIDID_NONCE_KEY = "duo.voidid.nonce";
const VOIDID_REDIRECT_KEY = "duo.voidid.redirect";
const VOIDID_CLIENT_ID = import.meta.env.VITE_VOIDID_CLIENT_ID?.trim() || "";
const VOIDID_REDIRECT_URI = import.meta.env.VITE_VOIDID_REDIRECT_URI?.trim() || "";

const apiKey = ref("");
const username = ref("");
const batchText = ref("Duolingo\nlearner_two");
const keyName = ref("");
const keys = ref<KeyMeta[]>([]);
const createdKey = ref("");
const result = ref<JsonValue | null>(null);
const resultOpen = ref(true);
const error = ref("");
const busy = ref(false);
const oauthBusy = ref(false);
const copied = ref(false);
const accessToken = ref("");
const voididBusy = ref(false);
const voididIdentity = ref<{ name?: string; email?: string; sub?: string } | null>(null);

const isVoidIdConfigured = computed(() => Boolean(VOIDID_CLIENT_ID && VOIDID_REDIRECT_URI));
const isLoggedIn = computed(() => Boolean(accessToken.value));
const formattedResult = computed(() => result.value === null ? "" : JSON.stringify(result.value, null, 2));

function setError(message: string) {
  error.value = message;
  result.value = null;
}
function readToken() {
  if (typeof window !== "undefined") accessToken.value = sessionStorage.getItem(TOKEN_KEY) || "";
}
function randomString(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Base64Url(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  new Uint8Array(digest).forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, headers: { Accept: "application/json", ...(init?.headers || {}) } });
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }
  if (!response.ok) throw new Error(`${response.status}: ${body?.error?.message || body?.message || "请求失败"}`);
  return body;
}
async function discoverVoidId() {
  const response = await fetch(`${VOIDID_ISSUER}/.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("VoidID 服务暂时不可用");
  const metadata = await response.json() as Record<string, unknown>;
  const authorization = typeof metadata.authorization_endpoint === "string" ? metadata.authorization_endpoint : "";
  const token = typeof metadata.token_endpoint === "string" ? metadata.token_endpoint : "";
  const userinfo = typeof metadata.userinfo_endpoint === "string" ? metadata.userinfo_endpoint : "";
  const issuer = typeof metadata.issuer === "string" ? metadata.issuer : "";
  const jwks_uri = typeof metadata.jwks_uri === "string" ? metadata.jwks_uri : "";
  if (!authorization || !token || !userinfo || !issuer || !jwks_uri) throw new Error("VoidID discovery 缺少必要 endpoint 或 jwks_uri");
  if (issuer !== VOIDID_ISSUER) throw new Error("VoidID discovery issuer 校验失败");
  const issuerOrigin = new URL(issuer).origin;
  for (const endpoint of [authorization, token, userinfo, jwks_uri]) {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:" || parsed.origin !== issuerOrigin) {
      throw new Error("VoidID discovery endpoint 校验失败");
    }
  }
  return { authorization, token, userinfo, issuer, jwks_uri };
}
async function connectVoidId() {
  if (typeof window === "undefined" || !isVoidIdConfigured.value) return;
  voididBusy.value = true; setError("");
  try {
    const metadata = await discoverVoidId();
    const state = randomString();
    const verifier = randomString(48);
    const nonce = randomString();
    const challenge = await sha256Base64Url(verifier);
    sessionStorage.setItem(VOIDID_STATE_KEY, state);
    sessionStorage.setItem(VOIDID_VERIFIER_KEY, verifier);
    sessionStorage.setItem(VOIDID_NONCE_KEY, nonce);
    sessionStorage.setItem(VOIDID_REDIRECT_KEY, VOIDID_REDIRECT_URI);
    const url = new URL(metadata.authorization);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: VOIDID_CLIENT_ID,
      redirect_uri: VOIDID_REDIRECT_URI,
      scope: "openid profile email",
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    window.location.assign(url.toString());
  } catch (e) {
    setError(e instanceof Error ? `VoidID 暂不可用，仍可使用 GitHub：${e.message}` : "VoidID 暂不可用，仍可使用 GitHub");
    voididBusy.value = false;
  }
}
async function connectGitHub() {
  if (typeof window === "undefined") return;
  oauthBusy.value = true; setError("");
  try {
    const resource = await json(RESOURCE_METADATA);
    const server = resource.authorization_servers?.[0] || resource.authorization_server;
    if (!server) throw new Error("资源元数据未提供 authorization server");
    const metadata = await json(`${String(server).replace(/\/$/, "")}/.well-known/oauth-authorization-server`);
    const registration = metadata.registration_endpoint;
    const authorization = metadata.authorization_endpoint;
    const token = metadata.token_endpoint;
    if (!registration || !authorization || !token) throw new Error("OAuth 元数据缺少 registration、authorization 或 token endpoint");
    const redirectUri = `${window.location.origin}${window.location.pathname}`;
    const registered = await json(registration, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Duolingo Userinfo Playground", redirect_uris: [redirectUri], token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"], scope: "mcp:read" }) });
    if (!registered.client_id) throw new Error("动态注册未返回 client_id");
    sessionStorage.setItem("duo.oauth.client_id", registered.client_id);
    const state = randomString();
    const verifier = randomString(48);
    const challenge = await sha256Base64Url(verifier);
    sessionStorage.setItem(STATE_KEY, state);
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    sessionStorage.setItem(REDIRECT_KEY, redirectUri);
    const url = new URL(authorization);
    url.search = new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: redirectUri, scope: "mcp:read", resource: RESOURCE, state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    window.location.assign(url.toString());
  } catch (e) { setError(e instanceof Error ? `OAuth 连接失败：${e.message}` : "OAuth 连接失败"); oauthBusy.value = false; }
}
async function handleVoidIdCallback() {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const state = params.get("state");
  const callbackError = params.get("error");
  if ((!code && !callbackError) || !state || !sessionStorage.getItem(VOIDID_STATE_KEY)) return false;
  voididBusy.value = true;
  try {
    const expectedState = sessionStorage.getItem(VOIDID_STATE_KEY);
    const verifier = sessionStorage.getItem(VOIDID_VERIFIER_KEY);
    const nonce = sessionStorage.getItem(VOIDID_NONCE_KEY);
    const redirectUri = sessionStorage.getItem(VOIDID_REDIRECT_KEY);
    if (state !== expectedState || !verifier || !nonce || redirectUri !== VOIDID_REDIRECT_URI) throw new Error("VoidID state 或回调参数校验失败");
    if (callbackError) throw new Error(`VoidID 授权已取消：${params.get("error_description") || callbackError}`);
    const metadata = await discoverVoidId();
    const response = await fetch(metadata.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: VOIDID_CLIENT_ID, redirect_uri: redirectUri, code_verifier: verifier }).toString() });
    const payload = await response.json() as Record<string, unknown>;
    if (!response.ok || typeof payload.access_token !== "string" || typeof payload.id_token !== "string") throw new Error("VoidID token 响应无效");
    const claims = await verifyVoidIdIdToken(payload.id_token, metadata, VOIDID_CLIENT_ID, nonce);
    const profileResponse = await fetch(metadata.userinfo, { headers: { Accept: "application/json", Authorization: `Bearer ${payload.access_token}` } });
    const profile = await profileResponse.json() as Record<string, unknown>;
    if (!profileResponse.ok || typeof profile.sub !== "string" || profile.sub !== claims.sub) throw new Error("VoidID userinfo subject 校验失败");
    voididIdentity.value = { name: typeof profile.name === "string" ? profile.name : undefined, email: typeof profile.email === "string" ? profile.email : undefined, sub: profile.sub };
    window.history.replaceState({}, document.title, redirectUri);
    return true;
  } catch (e) {
    setError(e instanceof Error ? `VoidID 登录失败，仍可使用 GitHub：${e.message}` : "VoidID 登录失败，仍可使用 GitHub");
    return true;
  } finally {
    [VOIDID_STATE_KEY, VOIDID_VERIFIER_KEY, VOIDID_NONCE_KEY, VOIDID_REDIRECT_KEY].forEach((key) => sessionStorage.removeItem(key));
    voididBusy.value = false;
  }
}
async function handleCallback() {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  if (!code && !params.get("error")) return;
  if (params.get("error")) { setError(`OAuth 授权失败：${params.get("error_description") || params.get("error")}`); return; }
  oauthBusy.value = true;
  try {
    const state = sessionStorage.getItem(STATE_KEY);
    const verifier = sessionStorage.getItem(VERIFIER_KEY);
    const redirectUri = sessionStorage.getItem(REDIRECT_KEY);
    const clientId = sessionStorage.getItem("duo.oauth.client_id");
    if (!state || params.get("state") !== state || !verifier || !redirectUri || !clientId) throw new Error("OAuth state 或临时参数校验失败");
    const resource = await json(RESOURCE_METADATA);
    const server = resource.authorization_servers?.[0] || resource.authorization_server;
    const metadata = await json(`${String(server).replace(/\/$/, "")}/.well-known/oauth-authorization-server`);
    const tokenResponse = await json(metadata.token_endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier, resource: RESOURCE }).toString() });
    if (!tokenResponse.access_token) throw new Error("token 响应未返回 access_token");
    sessionStorage.setItem(TOKEN_KEY, tokenResponse.access_token); accessToken.value = tokenResponse.access_token;
    window.history.replaceState({}, document.title, redirectUri); sessionStorage.removeItem(STATE_KEY); sessionStorage.removeItem(VERIFIER_KEY); sessionStorage.removeItem(REDIRECT_KEY);
  } catch (e) { setError(e instanceof Error ? `OAuth 回调失败：${e.message}` : "OAuth 回调失败"); } finally { oauthBusy.value = false; }
}
async function oauthRequest(path = "", init: RequestInit = {}) {
  if (!accessToken.value) throw new Error("请先连接 GitHub");
  const response = await fetch(`${KEY_API}${path}`, { ...init, headers: { Accept: "application/json", Authorization: `Bearer ${accessToken.value}`, ...(init.headers || {}) } });
  const text = await response.text();
  let payload: any = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = { raw: text }; }
  if (!response.ok) throw new Error(`${response.status}: ${payload?.error?.message || payload?.message || "OAuth 管理请求失败"}`);
  return payload;
}
async function listKeys() { busy.value = true; setError(""); try { const listed = await oauthRequest(); keys.value = listed?.keys || listed || []; result.value = keys.value; } catch (e) { setError(e instanceof Error ? e.message : "列出 key 失败"); } finally { busy.value = false; } }
async function createKey() { if (!keyName.value.trim()) return setError("请输入 key 名称"); busy.value = true; setError(""); try { const made = await oauthRequest("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: keyName.value.trim() }) }); createdKey.value = made.apiKey || made.api_key || ""; result.value = made; keyName.value = ""; await listKeys(); } catch (e) { setError(e instanceof Error ? e.message : "创建 key 失败"); } finally { busy.value = false; } }
async function revokeKey(id: string) { busy.value = true; setError(""); try { result.value = await oauthRequest(`/${encodeURIComponent(id)}`, { method: "DELETE" }); await listKeys(); } catch (e) { setError(e instanceof Error ? e.message : "撤销 key 失败"); } finally { busy.value = false; } }
async function rest(path: string, init: RequestInit) { if (!apiKey.value.trim()) throw new Error("请输入 API Key"); return json(`${API_BASE}${path}`, { ...init, headers: { Authorization: `Bearer ${apiKey.value.trim()}`, ...(init.headers || {}) } }); }
async function lookup() { if (!username.value.trim()) return setError("请输入 username"); busy.value = true; setError(""); try { result.value = await rest(`/users/${encodeURIComponent(username.value.trim())}`, { method: "GET" }); } catch (e) { setError(e instanceof Error ? e.message : "单查失败"); } finally { busy.value = false; } }
async function batchLookup() { const usernames = batchText.value.split(/[\n,]/).map((v) => v.trim()).filter(Boolean); if (!usernames.length) return setError("请输入至少一个 username"); busy.value = true; setError(""); try { result.value = await rest("/users/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usernames }) }); } catch (e) { setError(e instanceof Error ? e.message : "批查失败"); } finally { busy.value = false; } }
function logout() { if (typeof window !== "undefined") [TOKEN_KEY, STATE_KEY, VERIFIER_KEY, REDIRECT_KEY, "duo.oauth.client_id", VOIDID_STATE_KEY, VOIDID_VERIFIER_KEY, VOIDID_NONCE_KEY, VOIDID_REDIRECT_KEY].forEach((key) => sessionStorage.removeItem(key)); accessToken.value = ""; voididIdentity.value = null; keys.value = []; createdKey.value = ""; }
async function copyKey() { if (!createdKey.value) return; await navigator.clipboard.writeText(createdKey.value); copied.value = true; setTimeout(() => copied.value = false, 1500); }
onMounted(async () => { readToken(); if (typeof window !== "undefined") { const params = new URLSearchParams(window.location.search); if (params.get("code") || params.get("error")) { if (!(await handleVoidIdCallback())) await handleCallback(); } } });
</script>

<template>
  <section class="playground" aria-label="Duolingo Userinfo API Playground">
    <div class="pg-header"><div><p class="eyebrow">REST API · MCP tools</p><h2>Duolingo Userinfo Playground</h2><p class="muted">选择一个入口继续。VoidID 只提供可选的身份验证；GitHub OAuth 才是本服务 API Key 管理与 REST 调试的登录路径。</p><p v-if="voididIdentity" class="identity">{{ voididIdentity.name || voididIdentity.email || "VoidID 用户" }}<span v-if="voididIdentity.email"> · {{ voididIdentity.email }}</span></p></div></div>
    <div class="auth-panel" aria-labelledby="auth-title">
      <div><p class="auth-kicker">PLAYGROUND ACCESS</p><h3 id="auth-title">登录以管理 API Key</h3><p class="hint">GitHub OAuth 始终可用。VoidID 是可选入口，不会替代本服务的 GitHub 认证，也不会授予 REST 或 MCP 权限。</p></div>
      <div class="auth-actions"><span v-if="isLoggedIn" class="status" role="status">GitHub 已连接</span><span v-if="voididIdentity" class="status voidid-status" role="status">VoidID 已验证</span><ThreeUiDotBorderButton v-if="isVoidIdConfigured && !voididIdentity" variant="neutral" :disabled="voididBusy" @click="connectVoidId">{{ voididBusy ? "VoidID 连接中…" : "使用 VoidID" }}</ThreeUiDotBorderButton><ThreeUiDotBorderButton v-if="!isLoggedIn" variant="brand" :disabled="oauthBusy" @click="connectGitHub">{{ oauthBusy ? "连接中…" : "继续使用 GitHub" }}</ThreeUiDotBorderButton><button v-else class="secondary" @click="logout">退出</button></div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="grid">
      <article class="card"><h3>API Key 管理</h3><p class="hint">Key 管理使用 OAuth access token 和服务 scope <code>mcp:read</code>；这不是 GitHub scope。API Key 仅用于 REST 查询，新建 key 只显示一次。</p><div class="inline"><label for="key-name">名称</label><input id="key-name" v-model="keyName" placeholder="例如：本地调试" :disabled="!isLoggedIn" @keyup.enter="createKey" /><button class="primary" :disabled="!isLoggedIn || busy" @click="createKey">创建</button></div><div class="key-buttons"><button class="secondary" :disabled="!isLoggedIn || busy" @click="listKeys">列出 keys</button></div><div v-if="createdKey" class="one-time"><strong>新建 key（仅本次显示）</strong><code>{{ createdKey }}</code><button class="secondary" @click="copyKey">{{ copied ? "已复制" : "复制" }}</button></div><ul v-if="keys.length" class="key-list"><li v-for="key in keys" :key="key.id"><span><strong>{{ key.name }}</strong><small>{{ key.prefix || key.id }} · {{ key.createdAt || "" }}</small></span><button class="danger" :disabled="busy" @click="revokeKey(key.id)">撤销</button></li></ul></article>
      <article class="card"><h3>REST API 调试</h3><label for="api-key">API Key <span class="required">必填</span></label><input id="api-key" v-model="apiKey" type="password" autocomplete="off" placeholder="$API_KEY" /><div class="form-block"><label for="username">单查 username</label><div class="inline"><input id="username" v-model="username" placeholder="Duolingo" @keyup.enter="lookup" /><button class="primary" :disabled="busy" @click="lookup">GET /users/{username}</button></div></div><div class="form-block"><label for="batch">批查 usernames（每行或逗号分隔）</label><textarea id="batch" v-model="batchText" rows="3" /><button class="primary" :disabled="busy" @click="batchLookup">POST /users/batch</button></div></article>
    </div>
    <div v-if="result !== null" class="result"><button class="result-toggle" @click="resultOpen = !resultOpen" :aria-expanded="resultOpen">{{ resultOpen ? "⌄" : "›" }} 响应 JSON</button><p class="sensitive">响应含白名单 <code>profile</code> 和完整未脱敏 <code>rawData</code>；请按敏感数据处理。</p><pre v-show="resultOpen"><code>{{ formattedResult }}</code></pre></div>
  </section>
</template>

<style scoped>
.playground{margin:2rem 0;color:var(--vp-c-text-1)}.pg-header{display:flex;justify-content:space-between;gap:1rem;align-items:flex-start;border-bottom:1px solid var(--vp-c-divider);padding-bottom:1.25rem}.auth-panel{display:flex;justify-content:space-between;gap:1rem;align-items:center;margin-top:1rem;padding:1rem 1.1rem;border:1px solid color-mix(in srgb,var(--vp-c-brand-1) 36%,var(--vp-c-divider));border-radius:12px;background:linear-gradient(135deg,color-mix(in srgb,var(--vp-c-brand-soft) 55%,transparent),var(--vp-c-bg-soft))}.auth-panel h3{margin:.2rem 0 .25rem}.auth-kicker{margin:0;color:var(--vp-c-brand-1);font-size:.68rem;letter-spacing:.12em;font-weight:700}.auth-panel .hint{margin:.25rem 0 0;max-width:58ch}.eyebrow{font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;color:var(--vp-c-brand-1);margin:0 0 .35rem}.pg-header h2{margin:0;font-size:1.55rem}.muted,.hint{color:var(--vp-c-text-2);font-size:.9rem}.auth-actions{display:flex;gap:.55rem;align-items:center;white-space:nowrap}.status{color:#18794e;font-size:.85rem}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;margin-top:1rem}.card{border:1px solid var(--vp-c-divider);border-radius:10px;padding:1rem}.card h3{margin-top:0}.inline{display:flex;gap:.5rem;align-items:end}.inline label{display:block}.inline input{flex:1}label{display:block;font-size:.85rem;font-weight:600;margin:.7rem 0 .35rem}.required{font-weight:400;color:var(--vp-c-text-2)}input,textarea{box-sizing:border-box;width:100%;border:1px solid var(--vp-c-divider);border-radius:6px;background:var(--vp-c-bg);color:var(--vp-c-text-1);padding:.55rem .65rem;font:inherit}button{border:1px solid var(--vp-c-divider);border-radius:6px;padding:.55rem .8rem;background:var(--vp-c-bg);color:inherit;cursor:pointer;font:inherit;font-size:.85rem}button:disabled{cursor:not-allowed;opacity:.55}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid color-mix(in srgb,var(--vp-c-brand-1) 45%,transparent);outline-offset:2px}.voidid{background:var(--vp-c-bg-soft);border-color:var(--vp-c-brand-1);color:var(--vp-c-brand-1)}.voidid-status{color:var(--vp-c-brand-1)}.identity{margin:.45rem 0 0;color:var(--vp-c-text-2);font-size:.82rem}.primary{background:var(--vp-c-brand-1);border-color:var(--vp-c-brand-1);color:white}.secondary{background:var(--vp-c-bg-soft)}.danger{color:#b42318}.key-buttons{margin-top:.65rem}.one-time{display:grid;gap:.45rem;margin-top:.8rem;padding:.7rem;border-radius:6px;background:var(--vp-c-yellow-soft)}.one-time code{word-break:break-all}.key-list{list-style:none;padding:0;margin:.8rem 0 0}.key-list li{display:flex;justify-content:space-between;gap:.5rem;align-items:center;padding:.55rem 0;border-top:1px solid var(--vp-c-divider)}.key-list small{display:block;color:var(--vp-c-text-2);font-size:.72rem}.form-block{margin-top:.7rem}.form-block button{margin-top:.45rem}.error{color:#b42318;background:#fef3f2;border:1px solid #fecdca;border-radius:6px;padding:.65rem}.result{margin-top:1rem;border:1px solid var(--vp-c-divider);border-radius:10px;overflow:hidden}.result-toggle{border:0;border-radius:0;width:100%;text-align:left;font-weight:600}.sensitive{margin:0;padding:.65rem 1rem;background:var(--vp-c-yellow-soft);font-size:.82rem}.result pre{margin:0;padding:1rem;max-height:28rem;overflow:auto;background:var(--vp-code-block-bg);font-size:.78rem}.result code{white-space:pre-wrap;word-break:break-word}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}@media(max-width:700px){.pg-header,.grid{display:block}.auth-panel{display:block}.auth-actions{margin-top:1rem}.card+.card{margin-top:1rem}.inline{align-items:stretch;flex-wrap:wrap}.inline input{min-width:0}}
</style>
