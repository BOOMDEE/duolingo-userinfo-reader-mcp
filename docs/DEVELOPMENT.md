# 开发、测试与排错

## 环境

- Node.js 22 或更新版本
- pnpm 11（GitHub Actions 通过 `pnpm/action-setup` 安装）
- 运行时不需要 Duolingo 账号或个人凭据

```sh
pnpm install
pnpm check
pnpm docs:build
```

## 常用命令

```sh
pnpm dev          # 启动 MCP Worker 本地开发服务器
pnpm test         # Vitest 单元测试
pnpm typecheck    # TypeScript 严格类型检查
pnpm check        # 类型检查与单元测试
pnpm docs:dev     # 启动 VitePress 本地文档站
pnpm docs:build   # 构建静态文档到 docs/.vitepress/dist
pnpm docs:preview # 预览 VitePress 构建结果
```

本地 Worker 默认运行在 `http://localhost:8787`：MCP endpoint 为 `/mcp`，REST API 为 `/api/v1`，OpenAPI 描述为 `/api/v1/openapi.json`，健康检查为 `/health`。文档站开发服务默认是 `http://localhost:5173`。`/mcp` 需用 MCP Inspector 或兼容客户端访问；普通浏览器 GET 不是有效工具调用。

## 目录

```text
src/duolingo-api.ts    固定 API 请求、字段白名单、校验、批量并发控制
src/index.ts           MCP Worker 路由与工具
src/rest-api.ts        API Key 认证、REST 查询与 OpenAPI 文档
src/api-keys.ts        API Key 创建、哈希存储、验证与撤销
src/account-quota.ts   每账户配额与 API Key 索引 Durable Object
test/                  上游解析、配额、API Key、REST 与输入约束测试
docs/                  VitePress Markdown 文档源文件
  .vitepress/config.ts VitePress 导航、侧边栏和站内搜索
  .vitepress/theme/    REST Playground Vue 组件
wrangler.jsonc         MCP/REST Worker 与 mcp.duoinfo... 自定义域名
wrangler.docs.jsonc    VitePress 静态资源 Worker，提供新旧两个文档域名
.github/workflows/     应用手动部署与文档独立自动部署 workflow
```

文档改动推送到 `main` 后，`deploy-docs.yml` 会单独构建并部署文档 Worker：新域名为 `docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org`，旧域名 `docs.duoinfo.boomdee.dpdns.org` 保留为别名。应用 Worker 的发布仍由 `deploy.yml` 手动触发，需明确选择 `deploy`；文档发布不会自动更新应用。

`pnpm-workspace.yaml` 明确允许 `esbuild` 与 `workerd` 安装脚本（本地构建/模拟所需），并拒绝 `core-js-pure` 的安装脚本；新增可执行依赖时先审查来源和脚本，不要使用“批准全部”绕过。

## 测试原则

单元测试使用合成响应，不调用真实账号，不依赖 Duolingo 登录，也不保存个人资料。API Key 测试覆盖只保存哈希、验证、列表、撤销、每账户有效 Key 上限、REST Bearer 认证，以及单查/批查完整 `rawData`。端到端核验如需进行，应使用公开资料并遵守请求上限；不要将真实用户 JSON 加入 fixture、日志、截图或 Git 历史。

本地 Wrangler/Workerd 的外网请求可能受运行环境网络限制。若本地 MCP 握手通过但外网资料调用报 `network_error`，应先区分本地 egress 限制与代码缺陷；不得为了验证而自动部署到线上。

## 常见问题

- **`pnpm install` 失败：** 检查 Node/pnpm 版本与网络，使用与 `packageManager` 字段一致的 pnpm 版本；不要批准所有依赖脚本。
- **类型检查失败：** 先运行 `pnpm install --frozen-lockfile`，再检查 Wrangler / Agents SDK 版本是否与 lockfile 一致。
- **VitePress 找不到页面：** 确认 Markdown 文件名大小写与 `.vitepress/config.ts` 中的路由链接一致。
- **文档静态 Worker 没有输出目录：** 先运行 `pnpm docs:build`，确认 `docs/.vitepress/dist/index.html` 存在。
- **Cloudflare 自定义域名部署失败：** 检查 zone 是否在目标账户 Active、主机名是否已有 CNAME/冲突记录；不要未经确认删除 DNS。
- **上游 429：** 停止请求并稍后再试；不要增加并发或自动重试。
- **用户名未找到：** 确认拼写；本服务不会通过邮箱或模糊搜索推测用户名。
- **MCP 客户端连不上：** 使用 `/mcp` 而非根路径，并确认客户端支持 Streamable HTTP。
