# REST API Playground

<ApiPlayground />

## 中文

在上方 Playground 中可先使用配置好的 VoidID 做身份验证，也始终可以连接 GitHub 创建 API Key 并测试单查或批查。GitHub OAuth access token 只保存在当前浏览器标签页的 `sessionStorage`；VoidID token 仅由应用 Worker 在服务端交换和验证，不返回或持久化到浏览器；新建的 API Key 只在页面内存中显示一次，刷新后不会保留。

### 认证方式

- VoidID 是可选的 OpenID Connect 身份入口。它只在文档站构建时同时配置 `VITE_VOIDID_CLIENT_ID` 与 `VITE_VOIDID_REDIRECT_URI` 后显示，运行时通过应用 Worker 检查固定的 VoidNexus health/discovery 地址，并使用 authorization-code + PKCE S256 和 `openid profile email`。浏览器只将授权码、PKCE verifier 与 nonce 发送到应用 Worker 的固定 callback 路由；Worker 服务端交换 token、验证 ID token/JWKS 并请求固定 userinfo endpoint。回调 URI 必须与 VoidID 管理员登记值精确一致。
- 应用 Worker 仅对两个文档域名及本地 VitePress 开发域名开放精确 CORS；浏览器不直接请求 VoidNexus 的 token、JWKS 或 userinfo endpoint，因此 VoidNexus 的跨域 OPTIONS 响应不参与登录流程。未配置、health/discovery 失败、上游验证失败或代理 CORS 校验失败时，页面保留 GitHub 按钮；不会阻止应用启动，也不会隐藏或替代 GitHub。
- VoidID 目前只提供本页面的身份增强展示，不自动创建、合并或迁移账户，也不把 VoidID 身份映射到现有 GitHub subject；API Key 管理和 `/mcp` 仍使用本服务签发的 GitHub OAuth token。
- `/mcp` 始终要求本服务签发的 OAuth access token；API Key 不能调用 MCP。
- Key 管理使用 OAuth access token 和本服务 scope `mcp:read`。这是服务自己的权限范围，不是 GitHub OAuth scope；GitHub OAuth App 不申请额外 GitHub scopes。
- API Key 只用于 REST 用户资料查询。每个账户最多有 10 个有效 Key；撤销后立即失效。
- REST API 使用 `Authorization: Bearer $API_KEY`。CORS 允许浏览器跨源调用，但 Key 是持有者凭证，不要写入公开前端代码或提交到仓库。

Key 管理端点（使用 OAuth access token）：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/mcp/v1/api-keys` | 列出本账户的 Key |
| `POST` | `/mcp/v1/api-keys` | 创建 Key，正文为 `{"name":"本地调试"}`；完整 Key 仅返回一次 |
| `DELETE` | `/mcp/v1/api-keys/{id}` | 撤销 Key |

### REST 查询端点

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/v1/users/{username}` | 查询一个用户名 |
| `POST` | `/api/v1/users/batch` | 批量查询；正文为 `{"usernames":["Duolingo","learner_two"]}` |
| `GET` | `/api/v1/openapi.json` | OpenAPI 3.1 描述 |

单查和批查都会返回白名单 `profile` 与完整解析后的 `rawData`。`rawData` 不做字段过滤或脱敏，可能包含敏感或内部字段。批量没有固定用户名数量上限；每个请求体最多 64 KiB，并受每批 3 个并发上游请求、每用户 10 秒、每批 120 秒、每个上游响应 1 MiB、每批总响应 8 MiB 的边界约束。通过认证的 REST 查询与 `/mcp` 请求共享每账户配额：默认每 UTC 小时 200 次、每 UTC 日 400 次，可通过 `RATE_LIMIT_PER_HOUR` 和 `RATE_LIMIT_PER_UTC_DAY` 配置。

### 可运行示例

先在 Playground 创建 Key，然后在本机 shell 设置环境变量：

```bash
export API_KEY='粘贴刚创建的 Key'
```

单查：

```bash
curl -sS \
  -H "Authorization: Bearer $API_KEY" \
  "https://mcp.duoinfo.boomdee.dpdns.org/api/v1/users/Duolingo"
```

批查：

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"usernames":["Duolingo","learner_two"]}' \
  "https://mcp.duoinfo.boomdee.dpdns.org/api/v1/users/batch"
```

成功响应的结构示例（字段随上游数据变化）：

```json
{
  "username": "Duolingo",
  "status": "ok",
  "profile": { "username": "Duolingo", "totalXp": 12345 },
  "rawData": { "users": [{ "username": "Duolingo", "otherUpstreamFields": "..." }] }
}
```

批量响应包含按输入顺序排列的 `results` 和 `found`、`notFound`、`errors` 计数。单项的上游错误会作为 `status: "error"` 返回，不会覆盖同批其他结果。

### 常见错误

缺少或无效的 API Key 返回 `401`：

```json
{
  "error": {
    "code": "unauthorized",
    "message": "A valid API key is required in the Authorization: Bearer header."
  }
}
```

达到账户配额返回 `429`，响应附带窗口限额、剩余次数、重置时间和 `retryAfterSeconds`；HTTP 头也会提供 `Retry-After`。请求体超出 64 KiB 返回 `413`。完整配额和边界见[认证说明](AUTHENTICATION.md)，字段风险见[隐私与安全](SECURITY.md)，MCP 工具定义见[API 文档](API.md)。

## English

Use the playground above for optional VoidID identity verification when configured, or sign in with GitHub (always available) to create an API key and try single or batch lookups. GitHub OAuth access tokens stay in the current tab's `sessionStorage`; VoidID tokens are exchanged and verified only by the application Worker and are not returned to or persisted in the browser. A newly created API key is shown once in page memory and is not retained after refresh.

VoidID is an optional OpenID Connect identity enhancement. It is shown only when the docs build has both `VITE_VOIDID_CLIENT_ID` and the exact `VITE_VOIDID_REDIRECT_URI`; the application Worker checks fixed VoidNexus health/discovery endpoints and uses authorization-code + PKCE S256 with `openid profile email`. The browser sends the authorization code, PKCE verifier, and nonce only to the app's fixed callback route; the Worker exchanges the code, validates the ID token/JWKS, and fetches the fixed userinfo endpoint server-side. The docs origin never calls VoidNexus token, JWKS, or userinfo URLs, so their CORS preflight behavior does not block the flow. If VoidID is unconfigured or unavailable, a lightweight error leaves GitHub sign-in visible and usable. VoidID does not merge or migrate accounts and does not replace the service-issued GitHub OAuth token used by `/mcp` and API-key management.

`/mcp` always requires a service-issued OAuth access token; API keys do not work for MCP. Key management uses the OAuth token and the service's `mcp:read` scope. That is a service scope, not a GitHub OAuth scope: the GitHub OAuth App requests no additional GitHub scopes. API keys authorize REST profile lookups only. Each account can have up to 10 active keys; revocation takes effect immediately.

REST routes are `GET /api/v1/users/{username}`, `POST /api/v1/users/batch`, and `GET /api/v1/openapi.json`. Send the API key as `Authorization: Bearer $API_KEY`. REST responses include the allowlisted `profile` and complete parsed `rawData`; the latter is not redacted and may contain sensitive or internal fields. Batch requests have no fixed username-count ceiling, but are bounded by a 64 KiB request body, three concurrent upstream calls, 10 seconds per user, 120 seconds per batch, 1 MiB per upstream response, and 8 MiB aggregate response budget. Authenticated REST lookups and `/mcp` requests share the per-account quota: 200 requests per UTC hour and 400 per UTC day by default, configurable through `RATE_LIMIT_PER_HOUR` and `RATE_LIMIT_PER_UTC_DAY`.

Create a key in the playground, then run the [single-user](#可运行示例) or batch `curl` example above after setting `API_KEY` in your shell. The REST API allows cross-origin browser requests; keep keys out of public client-side code and source control.
