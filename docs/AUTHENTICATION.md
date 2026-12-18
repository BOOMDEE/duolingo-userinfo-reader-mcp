# OAuth authentication / OAuth 身份认证

## 中文

### 哪些请求需要登录

`POST https://mcp.duoinfo.boomdee.dpdns.org/mcp` 必须携带本服务签发的 OAuth 2.1 Bearer access token；没有有效 token 的 MCP 请求会收到含 `resource_metadata` 的 OAuth `401` challenge。REST 资料查询使用账户 API Key，API Key 不能调用 `/mcp`。公开的 `GET /api/v1/openapi.json` 提供 REST OpenAPI 描述；`GET /health` 仅用于健康检查，不提供资料查询能力。

本服务为每个 MCP 客户端显示独立同意页，然后要求用户通过 GitHub OAuth 登录。只有批准同意并完成 GitHub 登录，客户端才能取得本服务签发、限定 `mcp:read` scope 的 token。`mcp:read` 是本服务定义的 scope，不是 GitHub OAuth scope；GitHub OAuth App 不申请额外 GitHub scopes。授权使用 OAuth state、浏览器绑定 cookie 和 PKCE S256；拒绝授权或 GitHub 登录失败时会以安全错误返回客户端。服务接受任何有效 GitHub 账号，目前没有 GitHub 用户/组织 allowlist。

GitHub OAuth App 不请求仓库、组织、邮箱或写入权限。GitHub access token 只用于一次 `GET https://api.github.com/user` 验证身份，随后丢弃，不写入 KV 或授权 token。Cloudflare OAuth Provider 会在 `OAUTH_KV` 中保存 OAuth 客户端、授权与 token 状态；授权主体只使用 GitHub 数字用户 ID。Duolingo 查询结果（包括 `rawData`）不会写入 KV、D1、R2 或应用日志。

> `rawData` 是完整解析后的 Duolingo 上游 JSON，可能包含邮箱、电话、课堂或内部字段。GitHub 登录只认证 MCP 调用者，不会让 `rawData` 脱敏；仍应只授权可信客户端。详见[隐私与安全](SECURITY.md)。

### 每个 GitHub 账户的请求配额

每个 GitHub 账户的通过认证资料查询请求分别计数：每个有效服务 OAuth Bearer token 请求的 `/mcp` HTTP 请求，以及每个有效 API Key 请求的 REST 单查或批查，各计 1 次；MCP 初始化、工具调用、通知及重试均按 HTTP 请求计数。Key 管理、OpenAPI、健康检查、OAuth 流程和无效凭证不计入。默认每个 UTC 小时最多 **200 次**、每个 UTC 自然日最多 **400 次**，到整点和 UTC 午夜分别重置。

在 Cloudflare Dashboard 中打开 **Workers & Pages → Overview → `duolingo-userinfo-reader-mcp` → Settings → Variables and Secrets → Add variable**，选择 **Text** 类型，按需添加：

| 变量名 | 默认值 | 用途 |
| --- | --- | --- |
| `RATE_LIMIT_PER_HOUR` | `200` | 每 GitHub 账户每 UTC 小时请求数 |
| `RATE_LIMIT_PER_UTC_DAY` | `400` | 每 GitHub 账户每 UTC 日请求数 |

变量可以不设置，代码会采用默认值。每个值必须是 1–1,000,000 的正整数；缺失或非法的值会**单独回退**到对应默认值。修改后在 Dashboard 部署新版本。Wrangler 配置启用 `keep_vars: true`，让后续 GitHub Actions/Wrangler 部署保留这些 Dashboard 变量。每账户计数由 SQLite Durable Object 对相应 GitHub 数字 ID 原子更新，跨 Worker 实例共享；只保存时间窗口计数，不保存 Duolingo 查询结果。达到配额时返回 HTTP `429` 和 `Retry-After`；共享计数器暂时不可用时返回 `503` 并拒绝请求，避免绕过限额。

### API Key 管理

使用服务 OAuth access token（scope `mcp:read`，通过 `Authorization: Bearer $OAUTH_TOKEN` 发送）调用以下管理端点。它们不是 MCP tools，且不需要或申请额外 GitHub scopes：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/mcp/v1/api-keys` | 列出当前账户的 API Key |
| `POST` | `/mcp/v1/api-keys` | 以 `{"name":"本地调试"}` 创建 Key；完整 Key 只返回一次 |
| `DELETE` | `/mcp/v1/api-keys/{id}` | 撤销 Key |

每个账户最多有 **10 个有效 Key**。REST 查询以 `Authorization: Bearer $API_KEY` 认证；API Key 只适用于 `/api/v1/users/...`，不能访问 `/mcp` 或管理其他 Key。Key secret 只在创建响应中显示，服务端保存其 SHA-256 哈希。也可使用[内嵌 Playground](PLAYGROUND.md)管理和试用 Key。

### 批量与资源边界

MCP 和 REST 批量查询都没有固定的用户名数量上限，允许一次明确提交超过 10 个用户名。服务仍应用以下边界；超过时会对相应项目返回安全的结构化错误，或直接以 HTTP 413 拒绝过大的请求体：

- MCP POST 请求体最多 **64 KiB**；OAuth 同意表单最多 **8 KiB**。
- 每个用户名最多 50 个字符，只接受字母、数字、点、下划线和连字符；同批重复用户名会被拒绝。
- 每批最多 **3 个** Duolingo 上游请求并发；单个上游请求最多 **10 秒**，整批最多 **120 秒**。
- 单个上游 JSON 响应最多 **1 MiB**；每批最多 **8 MiB** 的上游 JSON 响应预算。批次会为在途请求预留预算，耗尽后不会再启动新查询。

批次资源边界和账户请求配额彼此独立，也不是 Duolingo 全局速率配额。调用者仍应只查询有正当理由且明确提供的用户名，不要用于枚举、批量画像、骚扰或跟踪。

### OAuth App 与 Cloudflare 前置配置

1. 在 GitHub Developer settings 创建 **OAuth App**。建议 Homepage URL 使用 `https://mcp.duoinfo.boomdee.dpdns.org/`；Authorization callback URL 必须精确填写：

   `https://mcp.duoinfo.boomdee.dpdns.org/oauth/github/callback`

   此流程不申请 GitHub scopes；服务 token 的 `mcp:read` 只属于本服务，不要用 GitHub PAT 替代 OAuth App。
2. 确认 `wrangler.jsonc` 的 `OAUTH_KV` binding 指向部署所用 Cloudflare 账户中的有效 namespace。仓库配置已包含 namespace ID；若更换账户，先在目标账户创建 KV namespace 并更新该 ID。ID 不是 secret；部署工作流会验证 namespace 是否存在于当前账户。
3. 为 MCP Worker 设置以下两个 Worker secrets（值不要提交到仓库或公开日志）：

   ```sh
   pnpm exec wrangler secret put GITHUB_CLIENT_ID --config wrangler.jsonc
   pnpm exec wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.jsonc
   ```

   第一个命令输入 GitHub OAuth App 的 Client ID，第二个输入 Client Secret。不要把 OAuth Client Secret 配到 GitHub 仓库文件、`vars` 或公开 Actions 输出中。
4. MCP Worker 使用 `ACCOUNT_QUOTA` Durable Object 保存每账户配额并管理 Key 索引，使用 `API_KEY_STORE` Durable Object 保存每个 Key 的哈希。Wrangler 配置和 migration 会创建这些绑定。部署工作流会核对 KV namespace 与 Durable Object 绑定/迁移，并只检查 Worker secret **名称** `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` 是否存在；它不会读取或打印 secret 值。若配置缺失，工作流会在部署文档 Worker 或 MCP Worker 前失败。

生产部署由 GitHub Actions 手动运行，并要求明确选择 `deploy`；工作流使用 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` secrets，不会在 Actions 中启动交互式 Cloudflare 登录。

## English

### Which requests require sign-in

`POST https://mcp.duoinfo.boomdee.dpdns.org/mcp` requires a service-issued OAuth 2.1 Bearer access token. REST profile lookups use account API keys; API keys cannot call `/mcp`. The public `GET /api/v1/openapi.json` describes the REST API, while `GET /health` is health-only.

The server shows a separate consent page for each MCP client, then requires GitHub OAuth sign-in. Only after consent and GitHub authentication can a client obtain a service-issued token limited to `mcp:read`. This is a service scope, not a GitHub OAuth scope; the GitHub OAuth App requests no extra GitHub scopes. The flow uses OAuth state, browser-bound cookies, and PKCE S256. Denial and upstream sign-in failures are returned as safe client errors. Any valid GitHub account can sign in; there is currently no GitHub-user or organization allowlist.

The GitHub OAuth App requests no repository, organization, email, or write permissions. Its access token is used only for one `GET https://api.github.com/user` identity check, then discarded; it is not stored in KV or in OAuth token properties. Cloudflare's OAuth Provider stores OAuth client, grant, and token state in `OAUTH_KV`; the subject identifier is the GitHub numeric user ID. Duolingo lookup results, including `rawData`, are not stored in KV, D1, R2, or application logs.

> `rawData` contains the complete parsed Duolingo upstream JSON and may include email, phone, classroom, or internal fields. GitHub sign-in authenticates the MCP caller; it does not redact `rawData`. Authorize only trusted MCP clients. See [Privacy and security](SECURITY.md).

### Per-GitHub-account request quotas

Authenticated profile lookups are counted separately for each GitHub account. Each valid service OAuth request to `/mcp` and each valid API-key request to a REST single or batch route consumes one request; MCP initialization, tool calls, notifications, and retries each count as HTTP requests. Key management, OpenAPI, health checks, OAuth flow, and invalid credentials are excluded. Defaults are **200 requests per UTC hour** and **400 per UTC calendar day**, resetting on the UTC hour and at midnight UTC.

In Cloudflare Dashboard, open **Workers & Pages → Overview → `duolingo-userinfo-reader-mcp` → Settings → Variables and Secrets → Add variable**. Choose the **Text** type and add either or both variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `RATE_LIMIT_PER_HOUR` | `200` | Requests per GitHub account per UTC hour |
| `RATE_LIMIT_PER_UTC_DAY` | `400` | Requests per GitHub account per UTC day |

Leave either variable unset to use its code default. Each value must be a positive integer from 1 through 1,000,000; a missing or invalid value falls back **independently** to its default. Deploy a new version from the Dashboard after changing variables. The Wrangler config enables `keep_vars: true` so later GitHub Actions/Wrangler deployments preserve Dashboard variables. SQLite Durable Objects atomically share per-subject counters across Worker instances and store only time-window counts, not Duolingo lookup results. A reached quota returns HTTP `429` with `Retry-After`; if the shared counter is unavailable, the service fails closed with `503` instead of bypassing the limit.

### API key management

Use a service OAuth access token with the `mcp:read` scope in `Authorization: Bearer $OAUTH_TOKEN` to call `GET` or `POST /mcp/v1/api-keys`, or `DELETE /mcp/v1/api-keys/{id}`. These are OAuth-protected HTTP management endpoints, not MCP tools, and they do not request extra GitHub scopes. Each account can have up to **10 active keys**. The full key is returned only when created; the service stores its SHA-256 hash. API keys authorize `/api/v1/users/...` REST lookups only and cannot access `/mcp` or manage other keys. See the [embedded Playground](PLAYGROUND.md).

### Batch and resource limits

MCP and REST batch lookups have **no fixed username-count ceiling**, so a caller may explicitly submit more than 10 usernames in one request. These server-side limits still apply; exceeding one produces a safe structured per-user error or HTTP 413 for an oversized request body:

- MCP POST bodies: **64 KiB** maximum; OAuth consent forms: **8 KiB** maximum.
- Usernames: at most 50 characters, using letters, digits, dots, underscores, or hyphens; duplicate usernames in one batch are rejected.
- At most **3** concurrent Duolingo upstream requests; **10 seconds** per upstream request; **120 seconds** per batch.
- At most **1 MiB** per upstream JSON response and **8 MiB** of upstream JSON responses per batch. The batch reserves capacity for in-flight requests and starts no new query after the budget is exhausted.

Batch resource limits and account request quotas are independent, and neither is a global Duolingo rate quota. Query only usernames explicitly supplied for a legitimate purpose; do not use the service for enumeration, bulk profiling, harassment, or tracking.

### OAuth App and Cloudflare prerequisites

1. Create a **GitHub OAuth App** in GitHub Developer settings. A suggested Homepage URL is `https://mcp.duoinfo.boomdee.dpdns.org/`. Set the Authorization callback URL to this exact value:

   `https://mcp.duoinfo.boomdee.dpdns.org/oauth/github/callback`

   No GitHub scopes are requested. The service's `mcp:read` scope is separate from GitHub permissions. Do not substitute a GitHub PAT for this OAuth flow.
2. Confirm that the `OAUTH_KV` binding in `wrangler.jsonc` points to a valid namespace in the Cloudflare account used for deployment. The repository already contains a namespace ID; if changing accounts, create a KV namespace in the target account and update that ID. The ID is not a secret, and the deployment workflow verifies that the namespace exists in the active account.
3. Set these two Worker secrets for the MCP Worker (never commit their values or print them in public logs):

   ```sh
   pnpm exec wrangler secret put GITHUB_CLIENT_ID --config wrangler.jsonc
   pnpm exec wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.jsonc
   ```

   Enter the GitHub OAuth App Client ID in the first command and its Client Secret in the second. Do not put the OAuth Client Secret in repository files, Wrangler `vars`, or public Actions output.
4. The MCP Worker uses the `ACCOUNT_QUOTA` Durable Object for per-account quotas and the API-key index, and `API_KEY_STORE` for each API key's hash. Wrangler declares their bindings and migrations. Before deploying either Worker, the deployment workflow verifies the KV namespace and Durable Object bindings/migrations and checks only for the names `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`; it does not read or print secret values. Missing configuration stops the workflow before either deployment.

Production deployment is started manually in GitHub Actions, with `deploy` selected explicitly. The workflow uses the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets and does not perform interactive Cloudflare login.

## Optional VoidID identity enhancement

The documentation Playground may expose an optional VoidID button when both build-time variables are configured:

```sh
VITE_VOIDID_CLIENT_ID=the-client-id
VITE_VOIDID_REDIRECT_URI=https://docs.example.test/PLAYGROUND
```

The application Worker checks the live discovery document at `https://account.boomdee.dpdns.org/api/auth/.well-known/openid-configuration`, uses authorization-code + PKCE S256 with scopes `openid profile email`, and requires an exact redirect URI match. The browser sends the authorization code, PKCE verifier, and nonce only to the app's fixed callback route; the Worker exchanges the code, verifies the ID token/JWKS, and fetches the fixed userinfo endpoint server-side. The browser never calls VoidNexus token, JWKS, or userinfo endpoints directly, so VoidNexus CORS preflights do not participate in the flow. Configure the client only through the VoidID administrator; do not dynamically register clients from the browser and do not commit secrets. VoidID access and ID tokens are not returned to or persisted in the browser. VoidID is an optional identity enhancement only: GitHub OAuth remains visible and usable for this service's `/mcp` token and API-key management. If VoidID is missing, misconfigured, or unavailable, the Playground reports a lightweight message and keeps GitHub available. No automatic email linking, account merge, subject remapping, or data migration is implemented.

For the two production documentation hosts, register the same client (or explicitly host-specific clients) with these exact callback URIs; do not substitute a worker, API, or internal callback path:

- `https://docs.duoinfo.boomdee.dpdns.org/PLAYGROUND`
- `https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND`

The docs build must use the matching `VITE_VOIDID_REDIRECT_URI` for the hostname being published. A maintainer must register the client through the configured `VOIDID_ADMIN_EMAIL` administrator and provide the client ID and matching callback through the docs build environment before enabling the button. The pull-request CI builds both host variants and checks that each output contains only its exact callback.

## Protocol and platform references

- [MCP Authorization — 2026-07-28 specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [Cloudflare: OAuth for MCP servers](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/)
- [Cloudflare Workers OAuth Provider: upstream sign-in](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/upstream-sign-in.md)
- [GitHub: Authorizing OAuth Apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
- [GitHub REST API: Get the authenticated user](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)
