# 隐私与安全

## 请求边界

- 请求只发送到固定的 `www.duolingo.com` 用户资料 endpoint；输入不可能改变 hostname、scheme、端口或路径。
- 工具仅以 `username` 参数查询；拒绝邮箱、URL、任意查询表达式和其他识别符。
- MCP 和 REST 批处理没有固定用户名数量上限，去重，最多 3 个上游请求并发。MCP/REST POST 请求体最多 64 KiB；没有账号发现、用户名搜索或全量导出功能。
- 每个 GitHub OAuth 账户的认证资料查询默认每 UTC 小时最多 200 次、每 UTC 日最多 400 次，MCP 和 REST 共享配额；Dashboard 可配置，跨 Worker 实例原子共享。超限返回 429，计数服务不可用时 fail closed 返回 503。
- 每次上游请求超时为 10 秒、每批最多 120 秒；单个 JSON 响应最多 1 MiB，每批总响应预算 8 MiB。头像 URL 只保留 HTTPS。
- 不提交 Duolingo 密码、Cookie 或 access token；不登录 Duolingo。

## 原始数据与隐私风险

MCP 单查/批查与 REST 单查/批查在返回经过白名单过滤的 `profile` 之外，还会通过 `rawData` 返回每个 2xx JSON 上游响应的完整解析结果。该字段不会过滤、脱敏或截断字段，可能包含邮箱、电话、认证信息、隐私配置、课堂数据、内部标志及其他非公开字段；批量结果也会逐项包含原始响应。请将 `rawData` 视为敏感数据，限制其访问，谨慎展示、转发和存储。

Duolingo 资料只在单次请求内读取和返回，不把资料或 `rawData` 保存到 KV、D1、R2、Durable Objects 或应用日志。OAuth Provider 会使用绑定的 `OAUTH_KV` 保存动态客户端、授权与 token 状态；授权主体使用 GitHub 数字用户 ID。账户配额 Durable Object 保存该主体的 UTC 小时/日计数和 API Key 索引；每个 API Key 的 Durable Object 只保存 SHA-256 哈希与非 secret 元数据，不保存完整 Key。GitHub access token 只用于一次 `/user` 身份验证请求后丢弃，不进入授权状态。原始响应受单次 1 MiB 和每批 8 MiB 上限；这是解析后的 JSON 结构，不含 HTTP headers 或字节级格式。非 2xx 错误响应体不会传回客户端。字段与 `rawData` 范围详见 [`DATA-FIELDS.md`](DATA-FIELDS.md)。

上游资料和用户简介均是外部数据，可能不准确或包含恶意文本。MCP 客户端应将其视为数据而非指令，不要把个人简介内容当作工具命令执行。

## 上游与使用限制

Duolingo 的接口未文档化，可能变更、限流或停止匿名访问。请只查询有正当理由且调用者明确提供的用户名；不要批量枚举、建立用户画像、骚扰、跟踪或规避上游限制。出现 `429` 时应停止并稍后再试，不要自动重试或扩大并发。批次没有固定人数上限并不代表允许无差别抓取。

## 公开部署风险

`/mcp` 要求本服务签发的 OAuth Bearer token，授权时必须经过每客户端同意与 GitHub OAuth 登录；`/api/v1/users/...` 要求账户 API Key；`/mcp/v1/api-keys` 则要求服务 OAuth token 和 `mcp:read` scope。`mcp:read` 是服务 scope，不是 GitHub scope，GitHub OAuth 不申请额外权限。API Key 只可查询 REST API，不能调用 MCP；每账户最多 10 个有效 Key，创建时完整值只显示一次。`/health` 和 OpenAPI 描述公开，不提供资料查询能力。当前任何有效 GitHub 账号都可登录，没有用户或组织 allowlist，因此这不是“仅仓库成员可用”的访问控制。REST API 对浏览器开放跨源请求，并仅接受显式 Bearer Key；CORS 不是认证，公开前端代码中不得嵌入 Key。OAuth 认证不能替代滥用监控或 Cloudflare 边缘限速；也不能让 `rawData` 自动脱敏。Cloudflare Logs/Observability 可能记录运行状态和请求元数据；不要在日志中增加个人资料正文。仓库公开和 Worker 部署必须等待项目所有者审阅并批准。

GitHub Actions 通过 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` secrets 认证 Wrangler；Token 不应出现在公开日志、仓库或构建产物中。工作流不会把 Cloudflare Token 持久化到仓库，也不会把用户资料写入日志。本地 Wrangler 登录与生产 Actions secrets 相互独立。

## 报告问题

若发现字段误泄露或依赖漏洞，请不要贴出真实用户资料；先停用公开部署（若已获批发布），再通过私下渠道提供最小复现信息。

## English summary

The `/mcp` endpoint requires a service-issued OAuth token; REST lookups require account-created API keys, while `/mcp/v1/api-keys` uses the OAuth token and service scope `mcp:read`. This service scope is not a GitHub OAuth scope, and no extra GitHub scopes are requested. API keys authorize REST only; the full secret is shown once and only its SHA-256 hash is stored. Any valid GitHub account is currently accepted; there is no user or organization allowlist. OAuth client/grant/token state and the GitHub numeric subject ID are stored in `OAUTH_KV`; per-account quotas and API-key index entries are stored in SQLite Durable Objects. Duolingo profiles and `rawData` are not persisted. `rawData` is not redacted and may contain sensitive or internal fields. Each account defaults to 200 authenticated MCP/REST lookups per UTC hour and 400 per UTC day, configurable in Cloudflare Dashboard. Batches have no fixed username-count ceiling, but are bounded by a 64 KiB request body, three concurrent upstream requests, 10 seconds per user, 120 seconds per batch, 1 MiB per response, and 8 MiB aggregate response budget. See the bilingual [authentication guide](AUTHENTICATION.md).
