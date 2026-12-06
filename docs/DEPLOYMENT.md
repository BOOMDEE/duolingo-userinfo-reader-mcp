# GitHub Actions 手动部署到 Cloudflare Workers

本仓库只提供部署配置。当前不会调用 Cloudflare、创建 Worker、改动 DNS 或触发 GitHub Actions。仓库公开和任何线上部署均需尹嘉骐先审阅代码、工作流、权限与发布内容并明确批准。

## 两个部署目标

| 服务 | Wrangler 配置 | Worker 名称 | 自定义域名 |
| --- | --- | --- | --- |
| MCP API | `wrangler.jsonc` | `duolingo-userinfo-reader-mcp` | `mcp.duoinfo.boomdee.dpdns.org`，MCP 路径 `/mcp` |
| VitePress 文档站 | `wrangler.docs.jsonc` | `duolingo-userinfo-reader-docs` | `docs.duoinfo.boomdee.dpdns.org` |

文档站先用 `pnpm docs:build` 输出到 `docs/.vitepress/dist`，然后作为 Cloudflare Worker Static Assets 发布。两个 Worker 均关闭 `workers.dev` 入口，以免产生额外公网地址。

## Cloudflare 域名前置条件

Cloudflare Custom Domain 要求：

1. 目标域名所在的 DNS zone 在目标 Cloudflare 账户中处于 **Active** 状态，并且账户有权管理该 zone。
2. `mcp.duoinfo.boomdee.dpdns.org` 和 `docs.duoinfo.boomdee.dpdns.org` 没有与 Worker 冲突的现有 DNS 记录（尤其是已有 CNAME）。
3. DNS/证书配置由 Cloudflare Custom Domains/Wrangler 管理；部署后应等待证书就绪并验证两个 hostname。

Cloudflare 会为 Worker 自定义域名创建 DNS 记录并签发证书。若域名并不属于该账户的有效 zone、已有冲突 CNAME，或 zone 未激活，部署可能失败。不要在确认 zone 所有权之前删除现有 DNS 记录；先检查现状并由域名所有者决定如何迁移。

## 工作流保护

文件：`.github/workflows/deploy.yml`

- 只响应 `workflow_dispatch`，不会因 push、pull request 或定时任务自动部署。
- 仅 `main` 分支可以部署。
- 手动运行时必须把 `confirm_deployment` 设为 `deploy`；默认选择 `skip`，该任务会被跳过。
- 部署前执行依赖安装、TypeScript 检查、单元测试和 VitePress 构建。
- 通过 Wrangler 依次部署文档 Worker 和 MCP Worker。

运行 workflow 会实际更改线上服务与域名路由。不要在代码审阅阶段试跑。

## Cloudflare API Token

在 Cloudflare Dashboard 创建一个专用、可撤销、限制到目标账户的 API Token。部署需要允许 Wrangler 在该账户发布 Workers；绑定 Custom Domains 时可能还需要 Cloudflare 当前规定的域名/zone 相关权限。Cloudflare 的权限清单可能变化，创建 Token 前先核对 Dashboard 对当前 Workers Deploy 与 Custom Domains 的最小权限要求，仅选择目标账户和必要权限，不要用全局 API Key或开放到所有账户。

如果 Wrangler 在部署时报告缺少权限，应先核实具体 API 操作及所需作用域，再由账户所有者决定是否增加最小权限；不要自动扩大 Token 范围。自定义域名仍要求目标 zone 在该 Cloudflare 账户内 Active，并由账户所有者管理。

不要把 Token 写进仓库文件或 workflow。私有仓库中的凭据同样必须按 Secret 保护。

## GitHub Secrets

在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| Secret 名 | 用途 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 上一步创建的专用 Workers 部署 Token |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Dashboard 中目标账户的 Account ID |

## 手动触发

在仓库 **Actions → Deploy to Cloudflare Workers → Run workflow**：

1. 选择 `main` 分支。
2. 在 `confirm_deployment` 中明确选择 `deploy`；`skip` 是默认值。
3. 确认所有者已批准发布、两个域名的 zone/记录前置条件已核实、Secrets 无误后，再点击 **Run workflow**。
4. 检查 `Install`, `Check`, `Build VitePress`, `Deploy documentation`, `Deploy MCP` 步骤。
5. 部署完成后检查 `https://mcp.duoinfo.boomdee.dpdns.org/health`，再用 MCP Inspector 连接 `https://mcp.duoinfo.boomdee.dpdns.org/mcp`；打开 `https://docs.duoinfo.boomdee.dpdns.org/` 确认文档导航和页面。

工作流中的确认选项不能代替尹嘉骐对公开仓库和生产部署的最终批准。

## 发布后的访问控制

两个 hostname 都是公开互联网入口，除非额外配置 Cloudflare Access。每批最多 10 个用户名只限制单次调用，不能阻止他人分批枚举；公开前应决定是否添加认证或边缘速率限制。CORS 不是认证。

## 回滚

部署会创建新的 Worker 版本。出现异常时，在 Cloudflare Dashboard 对应 Worker 回滚到上一个已知版本，再检查健康状态、MCP 工具与文档站。不要以删除 DNS 或扩大 Token 权限作为排错捷径。
