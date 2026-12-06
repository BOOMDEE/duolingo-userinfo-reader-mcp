# Duolingo Userinfo Reader MCP

按 Duolingo 用户名读取公开资料的 MCP 服务，运行目标为 Cloudflare Workers，并附带 VitePress 文档站。

- **作者：尹嘉骐**
- **许可证：Apache-2.0**
- **GitHub 仓库：** `BOOMDEE/duolingo-userinfo-reader-mcp`（目标为私有仓库，待代码审阅）
- **MCP endpoint：** `https://mcp.duoinfo.boomdee.dpdns.org/mcp`
- **文档站：** `https://docs.duoinfo.boomdee.dpdns.org/`
- **项目状态：** 本地开发中；仓库暂不公开，Cloudflare Worker 和文档站均尚未部署。
- **接口：** `https://www.duolingo.com/2017-06-30/users?username={username}`

> 这是基于 Duolingo 网站未文档化接口的独立社区工具，不是 Duolingo 官方产品。开发期间已对公开账号进行过单次只读验证，但 Duolingo 不承诺接口兼容性或服务可用性。

## 功能

- 单用户名完整公开资料读取，返回 MCP `structuredContent` 和 JSON 文本。
- 批量查询最多 10 个明确提供的用户名；保持输入顺序，逐项返回成功、未找到或错误状态。
- 多用户比较：按公开总 XP 和连续打卡天数排名，并列出课程数。
- 单用户学习统计：汇总课程数、课程 XP、皇冠、语言组合及 XP 差值。
- 单独读取课程详情或成就视图。
- 输入校验、重复用户名拒绝、每次请求超时、响应体大小限制、批量并发上限和上游错误归一化。
- 公共字段白名单；丢弃邮箱/电话、账号安全、隐私设置、课堂、审核和未知字段。
- VitePress 文档站，与 MCP Worker 分开构建、分别绑定自定义域名。
- GitHub Actions 手动部署两个 Workers，带显式部署选择；仅提供工作流，不代表已部署。

## MCP 工具

| 工具 | 用途 | 查询量 |
| --- | --- | --- |
| `get_user_info` | 读取一个用户的完整白名单公开资料 | 1 个用户名 |
| `get_users_info` | 批量读取，逐项返回结构化结果 | 1–10 个用户名 |
| `compare_users` | 比较 XP、连续打卡天数、当前课程和课程数 | 2–10 个用户名 |
| `get_user_learning_stats` | 生成一个用户的学习统计摘要 | 1 个用户名 |
| `get_user_courses` | 返回课程列表、XP 和皇冠汇总 | 1 个用户名 |
| `get_user_achievements` | 返回白名单内的成就字段 | 1 个用户名 |

只接受用户名，不支持邮箱反查。批量工具只会请求调用时明确给出的用户名，不会搜索或枚举账号。每批去重，最多 3 个上游请求并发。详细输入、输出示例和字段表见 [`docs/API.md`](docs/API.md) 与 [`docs/DATA-FIELDS.md`](docs/DATA-FIELDS.md)。

## 本地开发

要求 Node.js 22+ 和 pnpm 11。

```sh
pnpm install
pnpm check
pnpm docs:build
pnpm dev
```

MCP 本地 endpoint：`http://localhost:8787/mcp`；健康检查：`http://localhost:8787/health`。文档站本地预览：`pnpm docs:dev`，默认 `http://localhost:5173`。

MCP endpoint 必须由兼容 MCP 的客户端调用，不能只在浏览器地址栏打开。可用 MCP Inspector 连接 `http://localhost:8787/mcp`，列出工具并试用。

## 自定义域名与发布

项目配置了两个独立 Workers：

- MCP：`mcp.duoinfo.boomdee.dpdns.org`（MCP 路径 `/mcp`）
- VitePress 文档：`docs.duoinfo.boomdee.dpdns.org`

Cloudflare 自定义域名要求相关域名位于 Cloudflare 账户中有效的 zone，且目标主机名不能有冲突记录。部署时 Wrangler 会配置自定义域名与证书；如 zone 不在该账户或存在既有 CNAME，部署会失败，需要先解决 DNS/zone 所有权问题。详见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。

GitHub Actions 仅响应手动触发；必须在 `main` 分支，并将 `confirm_deployment` 明确设为 `deploy`，之后才会运行检查并依次发布两个 Workers。

**不要在尹嘉骐审阅代码、文档、工作流和发布配置并明确批准之前公开仓库或运行部署工作流。** 当前部署配置已准备，但没有向 Cloudflare 发起部署。

## 文档导航

- [API 与 MCP 工具说明](docs/API.md)
- [数据字段、白名单和排除项](docs/DATA-FIELDS.md)
- [隐私与安全边界](docs/SECURITY.md)
- [本地开发、测试与排错](docs/DEVELOPMENT.md)
- [GitHub Actions 与 Cloudflare 部署](docs/DEPLOYMENT.md)
- [技术参考与来源](docs/REFERENCES.md)

## 重要边界

Duolingo 的接口是未文档化的，字段和限流策略可能随时改变。查询结果只代表接口当时返回的资料，不应当作官方数据导出或用于批量抓取、用户画像、骚扰、跟踪等用途。公开部署后，MCP endpoint 可被互联网上的调用者访问；每批数量上限不能阻止他人分次请求，因此公开前还需决定是否配置 Cloudflare Access 或边缘速率限制。

## 许可证

本项目按 [Apache License 2.0](LICENSE) 授权。
