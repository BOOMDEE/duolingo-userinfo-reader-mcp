# GitHub Actions 手动部署到 Cloudflare Workers

本工作流只允许所有者手动启动，并要求明确选择 `deploy`。GitHub Actions 通过 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` secrets 认证 Wrangler；Token 仅在作业中作为 secret 使用，不应提交、打印或写入构建产物。

## 两个部署目标

| 服务 | Wrangler 配置 | Worker 名称 | 自定义域名 |
| --- | --- | --- | --- |
| MCP API | `wrangler.jsonc` | `duolingo-userinfo-reader-mcp` | `mcp.duoinfo.boomdee.dpdns.org`，MCP 路径 `/mcp` |
| VitePress 文档站 | `wrangler.docs.jsonc` | `duolingo-userinfo-reader-docs` | `docs.duoinfo.boomdee.dpdns.org`（旧域名）与 `docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org`（指定新域名） |

文档站先用 `pnpm docs:build` 输出到 `docs/.vitepress/dist`，然后作为 Cloudflare Worker Static Assets 发布。两个 Worker 均关闭 `workers.dev` 入口，以免产生额外公网地址。旧域名保留在同一个 `duolingo-userinfo-reader-docs` Worker 上，新域名作为同 Worker 的第二个 Custom Domain，不迁移或删除旧服务。

文档变更由 `.github/workflows/deploy-docs.yml` 独立处理：`docs/**`、`wrangler.docs.jsonc` 或文档构建依赖变更推送到 `main` 时自动构建，也支持手动 `workflow_dispatch`。该工作流只执行文档 Worker 的 Wrangler 部署，不调用或覆盖 `wrangler.jsonc`，因此不会改变 MCP 应用 Worker 的 D1/R2/OAuth、Durable Object、变量、Secrets 或生产工作流。缺少 `CLOUDFLARE_API_TOKEN` 或 `CLOUDFLARE_ACCOUNT_ID` 时，构建仍会完成，但发布任务会明确跳过。

## Cloudflare 账户与域名前置条件

两份 Wrangler 配置都固定到 Account ID `92cc45745a6fd7dbbb4b0ce8b216fc17`。Account ID 是公开标识，不是密码或 API Token；登录时应使用有权管理该账户及目标 zone 的 Cloudflare 账号。

Cloudflare Custom Domain 要求：

1. 目标域名所在的 DNS zone 在该 Cloudflare 账户中处于 **Active** 状态，并且账户有权管理该 zone。
2. `mcp.duoinfo.boomdee.dpdns.org`、`docs.duoinfo.boomdee.dpdns.org` 和 `docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org` 没有与 Worker 冲突的现有 DNS 记录（尤其是已有 CNAME）。
3. DNS/证书配置由 Cloudflare Custom Domains/Wrangler 管理；部署后应等待证书就绪并验证两个 hostname。

Cloudflare 会为 Worker 自定义域名创建 DNS 记录并签发证书。若域名并不属于该账户的有效 zone、已有冲突 CNAME，或 zone 未激活，部署可能失败。不要在确认 zone 所有权之前删除现有 DNS 记录；先检查现状并由域名所有者决定如何迁移。

## GitHub OAuth 与 KV 前置配置

新版 MCP Worker 在 `/mcp` 强制 OAuth 身份认证；上线前先按[双语认证说明](AUTHENTICATION.md)准备下列配置：

1. 创建 GitHub OAuth App，将 Authorization callback URL 精确设为 `https://mcp.duoinfo.boomdee.dpdns.org/oauth/github/callback`。服务不请求 GitHub scopes，不要使用 PAT。
2. 在本部署账户创建 KV namespace，并把其真实 ID 写入 `wrangler.jsonc` 的 `OAUTH_KV` binding，替换 `REPLACE_WITH_OAUTH_KV_NAMESPACE_ID`。
3. 用 Wrangler 为 `duolingo-userinfo-reader-mcp` Worker 设置 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET` 两个 Worker secrets；不要将 secret 写入仓库、Wrangler `vars` 或 Actions 日志。
4. 可选：在 Cloudflare Dashboard 的 **Workers & Pages → Overview → `duolingo-userinfo-reader-mcp` → Settings → Variables and Secrets → Add variable** 中，选择 **Text** 并配置 `RATE_LIMIT_PER_HOUR`（默认 `200`）和/或 `RATE_LIMIT_PER_UTC_DAY`（默认 `400`）。值需为 1–1,000,000 的正整数；未设置或非法值分别回退到代码默认值。保存后在 Dashboard 部署新版本。`wrangler.jsonc` 设置 `keep_vars: true`，让后续 Wrangler/GitHub Actions 部署保留 Dashboard 环境变量。详情见[双语认证说明](AUTHENTICATION.md)。
5. 应用生产发布工作流会在部署应用 Worker 前，核对 `global_fetch_strictly_public` 标记、KV ID 格式、该 namespace 是否存在于当前 Cloudflare 账户、`ACCOUNT_QUOTA` SQLite Durable Object binding/migration，以及 MCP Worker 上两个 secret 名称是否存在。它只读取 secret 名称，不读取或输出值；缺配置时会停止。文档专用工作流不执行这些应用前置检查，只发布独立文档 Worker。可配置的配额变量不在仓库中预置，缺省时由代码启用 `200/400` 默认值。

GitHub OAuth Client ID/Client Secret 和 Cloudflare KV namespace ID 尚未写入仓库配置；项目所有者需要在批准生产发布前完成上述配置。GitHub OAuth callback 必须与上面的 URL 完全一致。

## 工作流保护

应用文件：`.github/workflows/deploy.yml`；文档文件：`.github/workflows/deploy-docs.yml`

- 只响应 `workflow_dispatch`，不会因 push、pull request 或定时任务自动部署。
- 仅 `main` 分支可以部署。
- 手动运行时必须把 `confirm_deployment` 设为 `deploy`；默认选择 `skip`，该任务会被跳过。
- 部署前执行锁定依赖安装、TypeScript 检查、单元测试、VitePress 构建，以及 OAuth KV、账户配额 Durable Object/migration 的静态配置检查。
- Wrangler 使用 Actions secrets 认证后，先核对远程 KV namespace 与 MCP Worker secrets；任何 OAuth 前置配置缺失都会在部署文档 Worker 或 MCP Worker 前终止。
- 全部预检通过后，才依次部署文档 Worker 和 MCP Worker。
- 文档工作流只构建并部署 `duolingo-userinfo-reader-docs`；缺少标准 Cloudflare secrets 时不会伪称已发布。

## GitHub Actions secrets 与本地登录

为仓库配置以下 GitHub Actions secrets：

| Secret | 用途 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 供 Wrangler 发布两个 Worker；应只授予部署所需权限 |
| `CLOUDFLARE_ACCOUNT_ID` | 指定目标 Cloudflare 账户；与 Wrangler 配置中的账户保持一致 |

工作流不会把 secret 值输出到日志，也不会把它们写入仓库或构建产物。Token 过期、权限不足或账户 ID 不匹配时，部署会在 Wrangler 步骤失败；这不代表线上服务已发布。

本地操作不依赖 GitHub Actions secrets。按 Wrangler 官方流程运行：

```sh
pnpm exec wrangler login
```

登录后可运行 `pnpm dev` 或经审阅后执行相应的 `pnpm exec wrangler deploy --config ...`。本地登录状态保存在开发机的 Wrangler 配置中，不应复制到仓库。

## GitHub Actions 日志与发布风险

仓库公开，Actions 日志和部署输出应视为公开信息。不要在命令、调试输出或提交内容中打印 API Token、GitHub OAuth Client Secret、KV 内容或用户资料。

## 手动触发与验证

在仓库 **Actions → Deploy to Cloudflare Workers → Run workflow**：

1. 选择 `main` 分支。
2. 在 `confirm_deployment` 中明确选择 `deploy`；`skip` 是默认值。
3. 确认所有者已批准发布、目标 zone/记录前置条件已核实，并准备好立即完成 Cloudflare API Token 认证后，点击 **Run workflow**。
4. 确认本次运行使用已配置的 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` secrets；工作流不会要求设备码或浏览器批准。
5. 检查 `Install locked dependencies`、`Run type checks and tests`、`Build VitePress documentation`、`Deploy documentation Worker` 和 `Deploy MCP Worker` 步骤。
6. 部署完成后检查 `https://mcp.duoinfo.boomdee.dpdns.org/health`，再用 MCP Inspector 连接 `https://mcp.duoinfo.boomdee.dpdns.org/mcp`；打开 `https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org/` 和保留的 `https://docs.duoinfo.boomdee.dpdns.org/`，确认两个别名都指向同一文档站。

工作流中的确认选项不能代替项目所有者对公开仓库和生产部署的最终批准。

## 发布后的访问控制

两个 hostname 都是公开互联网入口，但 `/mcp` 需要 GitHub OAuth，且每个 GitHub 账户默认最多每小时 200 次、每 UTC 日 400 次；部署者可以在 Worker Dashboard 中修改。批量工具没有固定的每批用户名数上限，但仍受请求体、并发、超时和响应预算限制。账户配额不能替代 Duolingo 上游限流或滥用监控；CORS 不是认证。

## 回滚

部署会创建新的 Worker 版本。出现异常时，在 Cloudflare Dashboard 对应 Worker 回滚到上一个已知版本，再检查健康状态、MCP OAuth discovery、GitHub 登录、MCP 工具与文档站。不要以删除 DNS 或改变登录范围作为排错捷径。
