# 快速开始

这是一份面向使用者和贡献者的最短路径。项目是运行在 Cloudflare Workers 上的远程 MCP 服务，不是 Duolingo 官方产品。

## 1. 连接远程服务

生产 MCP 地址是：

```text
https://mcp.duoinfo.boomdee.dpdns.org/mcp
```

健康检查地址是：

```text
https://mcp.duoinfo.boomdee.dpdns.org/health
```

`/mcp` 需要本服务签发的 OAuth 2.1 Bearer token。客户端应先读取受保护资源 metadata，再按 OAuth 流程完成 GitHub 登录和每客户端同意；普通浏览器直接打开 `/mcp` 不是工具调用方式。详细流程见 [OAuth 身份认证](AUTHENTICATION)。

REST 用户资料查询使用账户创建的 API Key，Key 只能调用 REST，不能代替 `/mcp` 的 OAuth。可在[内嵌 REST Playground](PLAYGROUND)通过 GitHub 登录创建、列出或撤销 Key，并试用单查和批查；OpenAPI 描述位于 `https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json`。

## 2. 选择工具

所有查询都要求调用者明确提供 Duolingo 用户名；服务不提供邮箱反查、模糊搜索或用户名枚举。

- `get_user_info`：读取一个用户的过滤后资料。
- `get_users_info`：按输入顺序批量读取多个用户名，并逐项报告状态。
- `compare_users`：比较 XP、连续打卡、当前课程和课程数。
- `get_user_learning_stats`：汇总 XP、课程、皇冠、语言和 XP 差值。
- `get_user_courses`：返回过滤后的课程及统计。
- `get_user_achievements`：返回过滤后的成就数组。

请求和响应的精确形状以 [MCP API 与工具](API) 为准。

## 3. 了解数据边界

单查和批查结果包含白名单 `profile`，并可能包含完整解析上游 JSON 的 `rawData`。`rawData` 不脱敏，可能含邮箱、电话、课堂或内部字段；请按敏感数据处理。字段白名单见 [数据字段与过滤规则](DATA-FIELDS)，使用边界见 [隐私与安全](SECURITY)。

批量没有固定用户名数量上限，但仍受 64 KiB 请求体、最多 3 个并发上游请求、单项 10 秒、整批 120 秒、单响应 1 MiB 和整批 8 MiB 响应预算约束。每个已认证 GitHub 账户的 MCP 与 REST 资料查询共享配额：默认每 UTC 小时 200 次、每 UTC 日 400 次，可配置。每个 MCP HTTP 请求以及每个 REST 单查或批查各计 1 次。

## 4. 本地运行

要求 Node.js 22+ 与 pnpm 11：

```sh
pnpm install
pnpm check
pnpm dev
```

本地 MCP 地址为 `http://localhost:8787/mcp`，健康检查为 `http://localhost:8787/health`。文档站使用：

```sh
pnpm docs:dev
pnpm docs:build
pnpm docs:preview
```

VitePress 构建产物位于 `docs/.vitepress/dist`。

## 5. 配置和发布

应用 Worker 使用根目录 `wrangler.jsonc`；文档站使用独立的 `wrangler.docs.jsonc`，不会覆盖应用的 D1/R2/OAuth/Actions 或运行配置。应用的 OAuth、KV、Worker secrets 和生产发布前置条件见 [部署](DEPLOYMENT) 与 [OAuth 身份认证](AUTHENTICATION)。

文档站的部署入口是仓库中的 `Deploy documentation Worker` 工作流。它只构建 `docs/` 并发布 `duolingo-userinfo-reader-docs`，目标域名为：

```text
https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org
```

旧域名 `https://docs.duoinfo.boomdee.dpdns.org` 保留为同一文档 Worker 的别名。文档更新工作流会在相关文件推送到 `main` 时自动运行，也可手动触发；它只部署文档 Worker。工作流需要仓库已有的 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`；缺少时会保留构建结果并明确跳过部署。

## 6. 参与开发

修改实现前先阅读 [开发、测试与排错](DEVELOPMENT)，并用合成测试数据验证。不要把真实 Duolingo 响应、个人资料或任何 token 写入 fixture、日志或提交历史。
