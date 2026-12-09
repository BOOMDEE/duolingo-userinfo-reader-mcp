---
layout: home
hero:
  name: Duolingo Userinfo Reader MCP
  text: 把公开学习资料，变成结构化 JSON
  tagline: 基于 Duolingo 2017-06-30 用户资料接口的 Cloudflare Workers MCP 服务
  actions:
    - theme: brand
      text: 查看工具 API
      link: /API
    - theme: alt
      text: 数据与隐私边界
      link: /SECURITY
features:
  - title: 单查与批查
    details: 按明确提供的用户名查询资料。批次无固定人数上限，受请求大小、超时、并发和响应预算约束。
  - title: 结构化学习数据
    details: 获取过滤后的学习资料，并可在 rawData 中查看完整解析 JSON 响应。
  - title: 对比与汇总
    details: 对比公开 XP 与连续打卡，生成课程统计、语言摘要和排名。
  - title: 原始数据风险
    details: rawData 不做脱敏，可能含邮箱、电话与内部字段；请按敏感数据处理。
  - title: 运行在 Workers
    details: MCP endpoint 强制 GitHub OAuth 身份认证；OAuth grant 存在 KV，Duolingo 资料不持久化。
  - title: GitHub OAuth 登录
    details: 每个 MCP 客户端单独授权，同意后以 GitHub OAuth 登录，获得 mcp:read token。
  - title: 手动发布门槛
    details: GitHub Actions 只允许手动运行，并要求明确选择部署确认；仓库和线上服务需经所有者审阅。
---

## 连接地址

- MCP endpoint：`https://mcp.duoinfo.boomdee.dpdns.org/mcp`
- 文档站：`https://docs.duoinfo.boomdee.dpdns.org/`
- 健康检查：`https://mcp.duoinfo.boomdee.dpdns.org/health`
- OAuth 回调：`https://mcp.duoinfo.boomdee.dpdns.org/oauth/github/callback`

以上是项目配置的目标地址；实际 DNS、自定义域名证书和线上部署完成后才会可用。

## 从这里开始

- [MCP API 与工具](API)：输入约束、JSON 结构和错误语义。
- [OAuth 身份认证与配置](AUTHENTICATION)：GitHub 登录流程、callback、KV/secrets 前置要求和技术边界。
- [数据字段与过滤规则](DATA-FIELDS)：区分白名单 `profile` 与可能包含敏感信息的 `rawData`。
- [隐私与安全](SECURITY)：rawData 风险、OAuth 状态存储、批量资源边界和公开部署注意事项。
- [开发、测试与排错](DEVELOPMENT)：本地启动与验证方式。
- [GitHub Actions 部署](DEPLOYMENT)：Actions secrets、公开日志风险、域名要求和手动部署步骤。

> 本项目使用 Duolingo 网站的未文档化接口，不是 Duolingo 官方产品。接口可能变化或限流；请只查询有正当理由且明确提供的用户名。


## English

Duolingo Userinfo Reader MCP is an independent Cloudflare Workers service for looking up public profiles by explicitly supplied username. It is not an official Duolingo product and uses an undocumented upstream endpoint.

- [MCP API and tools](API) — inputs, outputs, limits, and errors.
- [OAuth authentication](AUTHENTICATION) — GitHub sign-in, scopes, quota, and setup.
- [Data fields](DATA-FIELDS) — allowlisted `profile` fields versus complete `rawData`.
- [Privacy and security](SECURITY) — sensitive-data handling and usage boundaries.
- [Development](DEVELOPMENT) — local commands, tests, and troubleshooting.
- [Deployment](DEPLOYMENT) — manual Actions release, required secrets, and verification.

The `/mcp` endpoint requires a service-issued OAuth token. Each GitHub account defaults to 200 authenticated requests per UTC hour and 400 per UTC day. Batch lookups have no fixed username-count ceiling, but remain bounded by request size, concurrency, timeout, and response budgets. `rawData` is not redacted; treat it as sensitive.
