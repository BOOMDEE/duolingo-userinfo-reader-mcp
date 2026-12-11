# Duolingo Userinfo Reader MCP

按 Duolingo 用户名读取公开资料的 MCP 服务，运行目标为 Cloudflare Workers，并附带 VitePress 文档站。


[![Deploy to Cloudflare Workers](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/actions/workflows/deploy.yml/badge.svg)](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/actions/workflows/deploy.yml)
[![MCP health](https://img.shields.io/website?url=https%3A%2F%2Fmcp.duoinfo.boomdee.dpdns.org%2Fhealth&label=MCP%20health)](https://mcp.duoinfo.boomdee.dpdns.org/health)
[![Docs site](https://img.shields.io/website?url=https%3A%2F%2Fdocs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org%2F&label=Docs)](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/)
[![License](https://img.shields.io/github/license/BOOMDEE/duolingo-userinfo-reader-mcp)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/BOOMDEE/duolingo-userinfo-reader-mcp)](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/BOOMDEE/duolingo-userinfo-reader-mcp)](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/forks)
[![GitHub issues](https://img.shields.io/github/issues/BOOMDEE/duolingo-userinfo-reader-mcp)](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/issues)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)
![MCP](https://img.shields.io/badge/Protocol-MCP-6B4FBB)
![VitePress](https://img.shields.io/badge/Docs-VitePress-5C73E7?logo=vitepress&logoColor=white)

**中文** · [English](#english)

## 中文

按 Duolingo 用户名查询公开资料的 MCP 服务，以 Cloudflare Workers 为部署平台，并提供 VitePress 文档站。作者：**尹嘉骐**。这是独立社区项目，不是 Duolingo 官方产品；上游使用未文档化接口，兼容性和可用性由 Duolingo 决定。

| 服务 | 地址 |
| --- | --- |
| MCP | [`https://mcp.duoinfo.boomdee.dpdns.org/mcp`](https://mcp.duoinfo.boomdee.dpdns.org/mcp) |
| REST API | [`https://mcp.duoinfo.boomdee.dpdns.org/api/v1`](https://mcp.duoinfo.boomdee.dpdns.org/api/v1) |
| REST Playground | [`https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND`](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND) |
| OpenAPI | [`https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json`](https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json) |
| 健康检查 | [`https://mcp.duoinfo.boomdee.dpdns.org/health`](https://mcp.duoinfo.boomdee.dpdns.org/health) |
| 文档新域名 | [`https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/`](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/) |
| 文档旧域名（保留别名） | [`https://docs.duoinfo.boomdee.dpdns.org/`](https://docs.duoinfo.boomdee.dpdns.org/) |

### 功能

- `/mcp` 强制本服务签发的 OAuth 身份认证和每个 MCP 客户端的授权同意；`mcp:read` 是服务 scope，GitHub OAuth 不申请额外 GitHub scopes。
- REST 查询使用账户创建的 API Key；Key 只用于 REST，不适用于 `/mcp`。每个账户最多 10 个有效 Key，完整 Key 只显示一次。
- 每个 GitHub 账户的 MCP/REST 查询默认每 UTC 小时最多 200 次、每 UTC 日最多 400 次；部署者可在 Cloudflare Worker **Settings → Variables and Secrets** 中调整，未设置时采用代码默认值。
- 按明确提供的用户名读取单个或批量公开资料；无固定批量人数上限，最多 3 个并发请求并保持输入顺序。
- 提供用户资料、批量查询、XP/连续打卡比较、学习统计、课程和成就六个 MCP 工具。
- 返回结构化 JSON；每批请求体最多 64 KiB、最长 120 秒、上游总响应预算 8 MiB、单次查询 10 秒，并安全处理上游错误。
- 单查与批查都提供白名单过滤后的 `profile` 和完整解析上游 JSON 的 `rawData`。`rawData` 不做脱敏，可能包含邮箱、电话及内部/非公开字段；请视为敏感数据。不支持邮箱反查或用户名搜索。

### REST API 与 Playground

- `GET /api/v1/users/{username}`：查询一个用户名。
- `POST /api/v1/users/batch`：批量查询；没有固定的用户名数量上限，受请求体和上游资源预算约束。
- `GET /api/v1/openapi.json`：获取 OpenAPI 3.1 描述。
- 通过服务 OAuth token 管理 API Key：`GET` / `POST /mcp/v1/api-keys`、`DELETE /mcp/v1/api-keys/{id}`。该管理端点需要本服务 `mcp:read` scope，不使用 GitHub scopes。

打开[内嵌 Playground](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND)创建 Key 并试用；旧域名仍可访问同一页面。命令行示例：

```sh
curl -H "Authorization: Bearer $API_KEY" \
  "https://mcp.duoinfo.boomdee.dpdns.org/api/v1/users/Duolingo"
```

### MCP 工具

| 工具 | 用途 |
| --- | --- |
| `get_user_info` | 读取一个用户的白名单公开资料 |
| `get_users_info` | 批量读取明确提供的用户名（无固定人数上限），逐项返回状态 |
| `compare_users` | 比较 XP、连续打卡、当前课程和课程数 |
| `get_user_learning_stats` | 汇总 XP、课程、皇冠、语言和 XP 差值 |
| `get_user_courses` | 返回课程列表和统计 |
| `get_user_achievements` | 返回白名单内的成就信息 |

### 本地开发

要求 Node.js 22+ 与 pnpm 11。

```sh
pnpm install
pnpm check
pnpm docs:build
pnpm dev
```

本地 MCP 地址为 `http://localhost:8787/mcp`，健康检查为 `http://localhost:8787/health`；运行 `pnpm docs:dev` 可启动 VitePress。应用 Worker 的生产部署由 GitHub Actions 手动触发：选择 `main` 分支并明确选择 `deploy`。文档相关改动由独立 workflow 自动发布到文档 Worker，不会自动部署应用 Worker。发布应用前须按[认证说明](docs/AUTHENTICATION.md)创建 GitHub OAuth App、设置精确回调 URL、确认 `OAUTH_KV` namespace ID 属于目标 Cloudflare 账户，并配置两个 Worker secrets；应用工作流会在部署前预检这些配置。GitHub Actions 使用仓库 secrets `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`；本地 Wrangler 可使用 `pnpm exec wrangler login`。账户配额使用跨实例共享 Durable Object，Dashboard 可选变量为 `RATE_LIMIT_PER_HOUR` 和 `RATE_LIMIT_PER_UTC_DAY`，缺省为 200/400。

部署工作流要求配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` 两个 GitHub Actions secrets；Token 只作为 secret 注入，不应写入仓库或日志。本地开发或手动 Wrangler 操作可运行 `pnpm exec wrangler login`。详细步骤见[部署说明](docs/DEPLOYMENT.md)。

### 安全与使用边界

服务只请求 `https://www.duolingo.com/2017-06-30/users?username=...`。Duolingo 未承诺此接口的稳定性。批量没有固定用户名数限制，但请求体、并发、超时和累计响应都有技术边界；这些边界不等于 Duolingo 全局速率配额。`rawData` 可能包含邮箱、电话和内部字段，必须按敏感数据处理。请勿用于大规模抓取、用户画像、骚扰或跟踪。

### 文档

[API 与 MCP 工具](docs/API.md) · [OAuth 身份认证与配置](docs/AUTHENTICATION.md) · [数据字段与过滤规则](docs/DATA-FIELDS.md) · [隐私与安全](docs/SECURITY.md) · [开发与测试](docs/DEVELOPMENT.md) · [部署说明](docs/DEPLOYMENT.md) · [参考资料](docs/REFERENCES.md)

## English

An MCP server for looking up public Duolingo profiles by explicitly supplied username. It targets Cloudflare Workers and includes a VitePress documentation site. **Author: 尹嘉骐.** This is an independent community project, not an official Duolingo product. It uses an undocumented upstream endpoint, whose availability and compatibility are controlled by Duolingo.

| Service | URL |
| --- | --- |
| MCP | [`https://mcp.duoinfo.boomdee.dpdns.org/mcp`](https://mcp.duoinfo.boomdee.dpdns.org/mcp) |
| REST API | [`https://mcp.duoinfo.boomdee.dpdns.org/api/v1`](https://mcp.duoinfo.boomdee.dpdns.org/api/v1) |
| REST Playground | [`https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND`](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND) |
| OpenAPI | [`https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json`](https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json) |
| Health check | [`https://mcp.duoinfo.boomdee.dpdns.org/health`](https://mcp.duoinfo.boomdee.dpdns.org/health) |
| Documentation (new hostname) | [`https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/`](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/) |
| Documentation (retained alias) | [`https://docs.duoinfo.boomdee.dpdns.org/`](https://docs.duoinfo.boomdee.dpdns.org/) |

### Features

- `/mcp` requires a service-issued OAuth token and consent for each MCP client. `mcp:read` is a service scope; GitHub OAuth requests no extra GitHub scopes.
- REST lookups use account-created API keys, which do not work with `/mcp`. Each account can have up to 10 active keys; a full key is shown only once.
- Each GitHub account defaults to 200 MCP/REST lookups per UTC hour and 400 per UTC day. Deployers can adjust these values in the Cloudflare Worker **Settings → Variables and Secrets**; unset variables use the code defaults.
- Look up single profiles or batches of explicitly supplied usernames, with no fixed per-batch user-count ceiling. At most three upstream requests run concurrently, and results preserve input order.
- Six MCP tools for profile lookup, batch lookup, XP/streak comparison, learning statistics, courses, and achievements.
- Structured JSON responses, username validation, a 64 KiB MCP request-body limit, a 120-second batch deadline, an 8 MiB aggregate upstream-response budget, a 10-second per-user timeout, and safe upstream error handling.
- Single and batch lookups return both an allowlisted `profile` and `rawData` with the complete parsed upstream JSON. `rawData` is not redacted and may contain email, phone, and internal or non-public fields; treat it as sensitive. Email lookup and username search are not supported.

### REST API and Playground

- `GET /api/v1/users/{username}` looks up one username; `POST /api/v1/users/batch` looks up a batch with no fixed username-count ceiling.
- `GET /api/v1/openapi.json` serves the OpenAPI 3.1 description.
- Manage keys with a service OAuth token at `GET` / `POST /mcp/v1/api-keys` and `DELETE /mcp/v1/api-keys/{id}`. This management API uses the service's `mcp:read` scope and does not request GitHub scopes.

Create a key and try the [embedded Playground](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/PLAYGROUND); the previous docs hostname remains an alias. Example:

```sh
curl -H "Authorization: Bearer $API_KEY" \
  "https://mcp.duoinfo.boomdee.dpdns.org/api/v1/users/Duolingo"
```

### MCP tools

| Tool | Purpose |
| --- | --- |
| `get_user_info` | Read one allowlisted public profile |
| `get_users_info` | Look up explicitly supplied usernames (no fixed count ceiling) with per-user status |
| `compare_users` | Compare XP, streak, current course, and course count |
| `get_user_learning_stats` | Summarize XP, courses, crowns, languages, and XP difference |
| `get_user_courses` | Return the course list and aggregate statistics |
| `get_user_achievements` | Return allowlisted achievement fields |

### Local development

Requires Node.js 22+ and pnpm 11.

```sh
pnpm install
pnpm check
pnpm docs:build
pnpm dev
```

The local MCP endpoint is `http://localhost:8787/mcp`; its health endpoint is `http://localhost:8787/health`. Run `pnpm docs:dev` to start VitePress. The application Worker uses a manual GitHub Actions deployment: select `main` and explicitly choose `deploy`. Documentation changes use a separate workflow that automatically publishes only the docs Worker. Before releasing the application, create a GitHub OAuth App, set its exact callback URL, verify that the configured `OAUTH_KV` namespace belongs to the target Cloudflare account, and set both Worker secrets as described in the [authentication guide](docs/AUTHENTICATION.md). The application workflow preflights these requirements before deploying. Shared Durable Objects enforce the per-account quotas; optional Cloudflare Dashboard variables are `RATE_LIMIT_PER_HOUR` and `RATE_LIMIT_PER_UTC_DAY`, defaulting to 200/400.

The workflow expects the GitHub Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; the token is injected as a secret and must never be committed or printed. For local development or manual Wrangler operations, use `pnpm exec wrangler login`. See the [deployment guide](docs/DEPLOYMENT.md) for details.

### Security and usage

The service only calls `https://www.duolingo.com/2017-06-30/users?username=...`. Duolingo does not guarantee this endpoint's stability. Batches have no fixed username-count ceiling, but are bounded by request size, concurrency, timeout, and aggregate response budgets; these are not a global Duolingo rate quota. `rawData` may contain email, phone, or internal fields and must be handled as sensitive. Do not use this project for mass scraping, profiling, harassment, or tracking.

### Documentation

[REST Playground](docs/PLAYGROUND.md) · [API and MCP tools](docs/API.md) · [OAuth authentication and setup](docs/AUTHENTICATION.md) · [Data fields and filtering](docs/DATA-FIELDS.md) · [Privacy and security](docs/SECURITY.md) · [Development and testing](docs/DEVELOPMENT.md) · [Deployment](docs/DEPLOYMENT.md) · [References](docs/REFERENCES.md)

### License

Licensed under the [Apache License 2.0](LICENSE).

## 许可证

本项目按 [Apache License 2.0](LICENSE) 授权。
