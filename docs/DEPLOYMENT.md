# Cloudflare Workers 部署

应用生产发布由所有者手动启动，并要求明确选择 `deploy`。文档站另有独立工作流：文档相关变更推送到 `main` 时自动构建并尝试发布文档 Worker，也可手动触发。两个工作流均通过 GitHub Actions secrets 使用 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`；secret 值不得提交、打印或写入构建产物。

## 部署目标

| 服务 | Wrangler 配置 | Worker 名称 | 自定义域名和路径 |
| --- | --- | --- | --- |
| MCP 与 REST API | `wrangler.jsonc` | `duolingo-userinfo-reader-mcp` | `mcp.duoinfo.boomdee.dpdns.org`；MCP `/mcp`，REST `/api/v1` |
| VitePress 文档站 | `wrangler.docs.jsonc` | `duolingo-userinfo-reader-docs` | `docs.duoinfo.boomdee.dpdns.org`（保留旧域名）与 `docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org`（新域名） |

文档站先由 `pnpm docs:build` 输出到 `docs/.vitepress/dist`，再作为 Cloudflare Worker Static Assets 发布。两个 Worker 均关闭 `workers.dev` 入口。两个文档域名指向同一个文档 Worker；添加新域名不会迁移或删除旧服务。

## 域名与 Cloudflare 前置条件

两份 Wrangler 配置固定到 Cloudflare Account ID `92cc45745a6fd7dbbb4b0ce8b216fc17`。该 ID 是公开标识，不是密码或 API Token。目标 DNS zone 必须在该账户中处于 **Active** 状态，账户必须有权管理该 zone，且 `mcp.duoinfo.boomdee.dpdns.org`、`docs.duoinfo.boomdee.dpdns.org` 与 `docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org` 均不得存在与 Worker 冲突的记录（尤其是 CNAME）。Cloudflare Custom Domains/Wrangler 管理 DNS 和证书；部署后应等待证书就绪并验证两个文档 hostname。不要在确认 zone 所有权之前删除现有 DNS 记录。

## MCP Worker 的 OAuth 与 KV 配置

`/mcp` 强制 OAuth；REST 用户资料查询使用账户 API Key；Key 管理端点仍要求本服务 OAuth token。上线前：

1. 创建 GitHub OAuth App，将 Authorization callback URL 精确设为 `https://mcp.duoinfo.boomdee.dpdns.org/oauth/github/callback`。服务不申请额外 GitHub scopes；`mcp:read` 是服务自身 scope，不要使用 GitHub PAT 代替。
2. 确认 `wrangler.jsonc` 中已配置的 `OAUTH_KV` namespace ID 属于本次部署账户。若更换账户，先在目标账户创建 KV namespace 并更新该 ID；应用发布工作流会验证 namespace 存在。
3. 用 Wrangler 为 `duolingo-userinfo-reader-mcp` Worker 设置 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET` 两个 Worker secrets。不要把 secret 写入仓库、Wrangler `vars` 或 Actions 日志。
4. 可选：在 Cloudflare Dashboard 的 **Workers & Pages → Overview → `duolingo-userinfo-reader-mcp` → Settings → Variables and Secrets → Add variable** 中选择 **Text**，配置 `RATE_LIMIT_PER_HOUR`（默认 `200`）和/或 `RATE_LIMIT_PER_UTC_DAY`（默认 `400`）。每项须是 1–1,000,000 的正整数；未设置或非法值各自回退到代码默认值。保存后需部署新版本。Wrangler 设置 `keep_vars: true`，后续 GitHub Actions/Wrangler 部署会保留 Dashboard 变量。

`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` 仅作为 Worker secrets 管理，不写入仓库配置。`wrangler.jsonc` 已包含 `OAUTH_KV` namespace ID。应用发布工作流会在部署前核对 Client Metadata 所需的 `global_fetch_strictly_public` 标记、KV ID 格式与目标账户 namespace、`ACCOUNT_QUOTA` 和 `API_KEY_STORE` SQLite Durable Object bindings/migrations，以及两个 Worker secret 名称；它只检查 secret 名称，不读取或输出值。任何必需配置缺失都会在应用部署前停止。账户配额和 Key 元数据不会写入 Duolingo 查询结果。

## 工作流与权限边界

- 应用发布：`.github/workflows/deploy.yml` 仅响应 `workflow_dispatch`，仅允许 `main` 分支，并要求 `confirm_deployment=deploy`；默认值为 `skip`。预检、类型检查、测试和文档构建通过后，先部署文档 Worker，再部署 MCP Worker。
- 文档发布：`.github/workflows/deploy-docs.yml` 在 `docs/**`、`wrangler.docs.jsonc`、文档构建依赖或该工作流自身变更推送至 `main` 时运行，也支持手动 `workflow_dispatch`。它只构建并部署 `duolingo-userinfo-reader-docs`，不会更改 MCP 应用 Worker。缺少 `CLOUDFLARE_API_TOKEN` 或 `CLOUDFLARE_ACCOUNT_ID` 时，构建可完成，但部署会明确跳过。
- GitHub Actions 使用仓库 secrets `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`。Token 应限制为发布所需权限；工作流不会输出其值。

## 手动触发与验证

要发布应用，在仓库 **Actions → Deploy to Cloudflare Workers → Run workflow** 中选择 `main` 分支，将 `confirm_deployment` 设为 `deploy`，然后启动。检查依赖安装、`pnpm check`、`pnpm docs:build`、Cloudflare 配置预检、`Deploy documentation Worker` 和 `Deploy MCP Worker` 步骤。

文档相关变更通常会自动触发 `Deploy documentation Worker`；需要手动发布时，在 **Actions → Deploy documentation Worker → Run workflow** 启动。该路径只部署文档 Worker。

发布完成后核验：

- `https://mcp.duoinfo.boomdee.dpdns.org/health`
- `https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json`
- MCP 客户端对 `https://mcp.duoinfo.boomdee.dpdns.org/mcp` 的 OAuth 连接
- 新域名 `https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/` 与保留域名 `https://docs.duoinfo.boomdee.dpdns.org/` 的页面、导航和 Playground

## 安全与回滚

公开仓库中的 Actions 日志和部署输出都应视为公开信息。不要打印 API Token、GitHub OAuth Client Secret、KV 内容或用户资料。REST API 开放跨源请求但只接受显式 Bearer Key；CORS 不是认证。`/mcp` 使用服务 OAuth，REST 查询使用 API Key，Key 管理使用 OAuth；MCP 与 REST 查询共享每个账户默认每 UTC 小时 200 次、每 UTC 日 400 次配额。批量没有固定用户名数上限，但仍受请求体、并发、超时及响应预算限制。

出现异常时，在 Cloudflare Dashboard 将相应 Worker 回滚到上一个已知版本，再检查健康状态、OAuth discovery、GitHub 登录、REST OpenAPI、MCP 工具和文档站。不要以删除 DNS 记录或扩大登录权限作为排错捷径。
