---
layout: home
hero:
  name: Duolingo Userinfo Reader MCP
  text: 把公开学习资料，变成结构化 JSON
  tagline: 基于 Duolingo 2017-06-30 用户资料接口的 Cloudflare Workers MCP 服务
  actions:
    - theme: brand
      text: 快速开始
      link: /QUICKSTART
    - theme: alt
      text: 查看工具 API
      link: /API
features:
  - title: 单查与批查
    details: 按明确提供的用户名查询资料。批次无固定人数上限，受请求大小、超时、并发和响应预算约束。
  - title: 六个 MCP 工具
    details: 覆盖资料、批量查询、XP/连续打卡比较、学习统计、课程和成就。
  - title: 结构化结果
    details: profile 使用字段白名单；rawData 保留完整解析 JSON，请按敏感数据处理。
  - title: OAuth 保护
    details: /mcp 要求本服务签发的 OAuth 2.1 Bearer token；/health 仅提供公开健康检查。
  - title: Cloudflare Workers
    details: 应用 Worker 与文档静态资源 Worker 使用独立配置，文档不使用 Pages。
  - title: 开源可审阅
    details: 文档、源码和部署入口均在 GitHub 公开仓库中，欢迎按开发指南贡献。
---

## 直达入口

- **MCP endpoint**：[`https://mcp.duoinfo.boomdee.dpdns.org/mcp`](https://mcp.duoinfo.boomdee.dpdns.org/mcp)
- **健康检查**：[`https://mcp.duoinfo.boomdee.dpdns.org/health`](https://mcp.duoinfo.boomdee.dpdns.org/health)
- **文档新域名**：[`https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org`](https://docs.duolingo-userinfo-reader-mcp.boomdee.dpdns.org)
- **文档旧域名**：[`https://docs.duoinfo.boomdee.dpdns.org`](https://docs.duoinfo.boomdee.dpdns.org)
- **GitHub 仓库**：[`BOOMDEE/duolingo-userinfo-reader-mcp`](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp)

## 从这里开始

- [快速开始](QUICKSTART)：连接远程服务、本地开发和文档 Worker 发布路径。
- [MCP API 与工具](API)：输入约束、JSON 结构、错误语义和资源限制。
- [OAuth 身份认证](AUTHENTICATION)：GitHub 登录、授权同意、配额和 Worker 前置配置。
- [数据字段与过滤规则](DATA-FIELDS)：区分白名单 `profile` 与完整 `rawData`。
- [隐私与安全](SECURITY)：原始数据风险、资源边界和公开部署注意事项。
- [开发、测试与排错](DEVELOPMENT)：本地命令、目录结构和排错建议。
- [GitHub Actions 部署](DEPLOYMENT)：应用 Worker 与文档 Worker 的隔离部署说明。

> 本项目使用 Duolingo 的未文档化接口，不是 Duolingo 官方产品。接口可能变化或限流；请只查询有正当理由且明确提供的用户名。

## 许可证

本项目按 [Apache License 2.0](https://github.com/BOOMDEE/duolingo-userinfo-reader-mcp/blob/main/LICENSE) 授权。
