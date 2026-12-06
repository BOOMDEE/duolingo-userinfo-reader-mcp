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

## 项目对来源的处理

本仓库只保存以上公开资料的链接和技术要点，不把外部资料中的用户资料、密钥或其他敏感内容写入文档。Cloudflare 和 Duolingo 的在线行为仍须在审阅批准后通过正式部署环境验证；当前没有部署。
