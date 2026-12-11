---
layout: home
hero:
  name: Duolingo Userinfo Reader MCP
  text: 把公开学习资料，变成结构化 JSON
  tagline: 基于 Duolingo 2017-06-30 用户资料接口的 Cloudflare Workers MCP 与 REST 服务
  actions:
    - theme: brand
      text: 快速开始
      link: /QUICKSTART
    - theme: alt
      text: 打开 REST Playground
      link: /PLAYGROUND
    - theme: alt
      text: 查看工具 API
      link: /API
features:
  - title: 单查与批查
    details: 按明确提供的用户名查询；没有固定批次人数上限，但受请求大小、并发、超时和响应预算约束。
  - title: 六个 MCP 工具
    details: 覆盖资料、批量查询、XP/连续打卡比较、学习统计、课程和成就。
  - title: REST API 与 Playground
    details: 用 GitHub 登录管理 REST-only API Key，并在浏览器中测试单查和批查。
  - title: 结构化结果与完整 rawData
    details: profile 使用字段白名单；rawData 保留完整解析 JSON，不做脱敏，请按敏感数据处理。
  - title: OAuth 保护
    details: /mcp 始终要求服务签发的 OAuth 2.1 Bearer token；GitHub OAuth 不申请额外 scopes。
  - title: 独立 Workers 部署
    details: 应用 API 与 VitePress 静态文档使用独立配置；文档站通过两个域名访问。
---

## 直达入口

- **MCP endpoint**：[`https://mcp.duoinfo.boomdee.dpdns.org/mcp`](https://mcp.duoinfo.boomdee.dpdns.org/mcp)
- **REST API**：[`https://mcp.duoinfo.boomdee.dpdns.org/api/v1`](https://mcp.duoinfo.boomdee.dpdns.org/api/v1)
- **OpenAPI 描述**：[`https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json`](https://mcp.duoinfo.boomdee.dpdns.org/api/v1/openapi.json)
- **健康检查**：[`https://mcp.duoinfo.boomdee.dpdns.org/health`](https://mcp.duoinfo.boomdee.dpdns.org/health)
- **文档新域名**：[`https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org`](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org)
- **文档旧域名**：[`https://docs.duoinfo.boomdee.dpdns.org`](https://docs.duoinfo.boomdee.dpdns.org)
- **GitHub 仓库**：[`BOOMDEE/duolingo-userinfo-reader-mcp`](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp)

## 从这里开始

- [快速开始](QUICKSTART)：连接远程 MCP、本地开发与部署路径。
- [REST API Playground](PLAYGROUND)：创建 API Key，试用 REST 单查和批查，并查看可运行 curl 示例。
- [MCP API 与工具](API)：输入约束、JSON 结构、错误语义和资源限制。
- [OAuth 身份认证](AUTHENTICATION)：GitHub 登录、授权同意、API Key 管理与账户配额。
- [数据字段与过滤规则](DATA-FIELDS)：区分白名单 `profile` 与完整 `rawData`。
- [隐私与安全](SECURITY)：原始数据风险、资源边界和公开部署注意事项。
- [开发、测试与排错](DEVELOPMENT)：本地命令、目录结构和排错建议。
- [GitHub Actions 部署](DEPLOYMENT)：应用 Worker 与文档 Worker 的隔离发布流程。

> 本项目使用 Duolingo 的未文档化接口，不是 Duolingo 官方产品。接口可能变化或限流；请只查询有正当理由且明确提供的用户名。

每个 GitHub 账户默认每 UTC 小时最多 200 次、每 UTC 日最多 400 次认证资料查询，部署者可配置。批量没有固定用户名数上限；请求体、上游并发、超时和响应大小仍受限制。

## English summary

An independent Cloudflare Workers MCP and REST service for explicitly supplied Duolingo usernames. `/mcp` always requires a service-issued OAuth token; GitHub OAuth requests no extra GitHub scopes. REST lookups use account-created API keys, which do not work with MCP. Each account defaults to 200 authenticated lookups per UTC hour and 400 per UTC day. Batches have no fixed username-count ceiling but remain bounded by request, concurrency, timeout, and response budgets. `rawData` contains the complete parsed upstream JSON and is not redacted; treat it as sensitive.

## 许可证

本项目按 [Apache License 2.0](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/blob/main/LICENSE) 授权。
