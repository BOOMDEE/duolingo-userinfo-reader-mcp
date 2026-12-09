# 参考资料与来源

## Duolingo 用户资料接口

- **接口观察记录：** [Duolingo 2017-06-30 用户接口](https://www.duolingo.com/2017-06-30/users?username=Duolingo)。开发期间于 2026-12-06 对公开品牌账号进行过一次只读请求，响应为 HTTP 200 和 JSON `users` 数组。该观察只证明当时 endpoint 可访问，不等于官方承诺、正式开发者 API 文档或未来兼容保证。
- **独立社区实现参考：** [fosfomycin/duolingo-api](https://github.com/fosfomycin/duolingo-api)。其 README 描述了按 username 或 profile ID 使用未认证资料接口的社区做法。它不是 Duolingo 官方文档，本项目只把它作为历史实现背景，不复用其未经筛选的字段透传方式。
- **官方状态：** Duolingo 未提供该 endpoint 的公开稳定性说明。本项目在外部版本变化时会先按字段白名单核对，不会默认透传新增字段。

## MCP 与 Cloudflare Workers

- **Cloudflare：Build a Remote MCP server** — <https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/>。说明在 Cloudflare Workers 使用 Streamable HTTP 的远程 MCP 服务器及 `/mcp` 连接方式。
- **Cloudflare：MCP Server / `createMcpHandler`** — <https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/>。说明 `agents/mcp/server` 的 stateless handler、MCP SDK v2 服务器工厂、工具注册和 Worker 调用形式。本项目用 `structuredContent` 返回 JSON，同时兼容 MCP 的 SSE/JSON 响应协商。
- **Cloudflare：Workers Static Assets** — <https://developers.cloudflare.com/workers/static-assets/>。说明 Wrangler `assets.directory` 如何把静态目录部署到 Workers。VitePress 输出目录为 `docs/.vitepress/dist`。
- **Cloudflare：Custom Domains** — <https://developers.cloudflare.com/workers/configuration/routing/custom-domains/>。说明自定义域名需要 Cloudflare 中 Active 的 zone，Wrangler 可用 `routes` 的 `custom_domain` 配置；Cloudflare 会处理 DNS 与证书，主机名不能有冲突 CNAME，目标 zone 必须由账户控制。
- **Cloudflare：Environment variables** — <https://developers.cloudflare.com/workers/configuration/environment-variables/>。说明在 Dashboard 管理 Worker 变量；本项目的生产 Actions 认证使用 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` secrets，本地 Wrangler 可使用 `wrangler login`。
- **Cloudflare：Environment variables** — <https://developers.cloudflare.com/workers/configuration/environment-variables/>。说明在 Dashboard 的 Workers & Pages → Worker → Settings → Variables and Secrets 添加环境变量；配额设置使用非敏感的 Text variables `RATE_LIMIT_PER_HOUR` 和 `RATE_LIMIT_PER_UTC_DAY`。
- **Cloudflare：Wrangler configuration** — <https://developers.cloudflare.com/workers/wrangler/configuration/>。说明 Dashboard 环境变量默认会在下一次 Wrangler 部署时被配置文件覆盖；顶层 `keep_vars: true` 可保留 Dashboard 设置。本项目用此选项支持部署者在 Dashboard 单独调节配额。

## OAuth 与 GitHub 身份认证

- **MCP Authorization — 2026-07-28** — <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization>。定义 MCP OAuth 授权、受保护资源发现、授权服务器发现及 scope challenge 的协议流程。
- **MCP Authorization Server Discovery — 2026-07-28** — <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery>。MCP 服务器必须通过 401 的 `WWW-Authenticate: ... resource_metadata=...` 或 RFC 9728 well-known URI 提供受保护资源 metadata；客户端按资源路径依次回退检查路径专用 URI 与根 URI。
- **RFC 9728：OAuth 2.0 Protected Resource Metadata** — <https://www.rfc-editor.org/rfc/rfc9728.html>。当资源 URI 为 `https://host/mcp` 时，路径专用 metadata URI 为 `https://host/.well-known/oauth-protected-resource/mcp`；metadata 中的 `resource` 必须与资源 URI 完全一致。
- **Cloudflare：OAuth for MCP servers** — <https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/>。说明 Cloudflare Workers 上 MCP OAuth Provider 的授权服务器与受保护资源配置。
- **Cloudflare Workers OAuth Provider：Signing in through another provider** — <https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/upstream-sign-in.md>。说明按客户端征求同意、上游 OAuth state、浏览器绑定、PKCE 和回调事务处理。
- **GitHub：Authorizing OAuth Apps** — <https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps>。说明 OAuth App 授权码流程，`state` 强烈建议使用；GitHub 支持 `code_challenge` / `code_verifier`，仅支持 PKCE `S256`。
- **GitHub REST API：Get the authenticated user** — <https://docs.github.com/en/rest/users/users#get-the-authenticated-user>。说明通过 GitHub access token 读取当前账号身份；本项目只读取数字用户 ID，并立即丢弃 token。
- **GitHub REST API：API Versions** — <https://docs.github.com/en/rest/about-the-rest-api/api-versions>。官方支持版本表包含 `2026-03-10`，可作为身份验证 `/user` 请求的 `X-GitHub-Api-Version`。
- **GitHub：Creating a custom badge for your OAuth app** — <https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-a-custom-badge-for-your-oauth-app>。OAuth App 图标支持 PNG、JPG 或 GIF，文件须小于 1 MiB；GitHub 建议至少 200 × 200 px。官方流程允许在 Developer settings → OAuth apps 修改 Application logo 和 badge 背景。
- **GitHub：Creating an OAuth app** — <https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app>。说明 OAuth App 注册字段及 callback URL 的配置位置。

## 项目对来源的处理

本仓库只保存以上公开资料的链接和技术要点，不把外部资料中的用户资料、长期凭据或设备验证码写入文档。Cloudflare API Token 只应通过 GitHub Actions secrets 或本地 Wrangler 登录提供；不要把凭据写入仓库、日志或文档。线上行为以正式部署环境的实际验证为准。
