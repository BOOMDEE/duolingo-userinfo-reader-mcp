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
    details: 按明确提供的用户名查询资料。批次最多 10 人，逐项返回状态和 JSON 结果。
  - title: 结构化学习数据
    details: 获取白名单内的个人资料、课程、XP、打卡、语言和成就字段。
  - title: 对比与汇总
    details: 对比公开 XP 与连续打卡，生成课程统计、语言摘要和排名。
  - title: 默认少收集
    details: 不登录 Duolingo、不接收密码或 Cookie；邮箱、电话、课堂与内部字段被排除。
  - title: 运行在 Workers
    details: 无状态、无数据库、不持久化用户资料。MCP endpoint 与文档站分开部署。
  - title: 手动发布门槛
    details: GitHub Actions 只允许手动运行，并要求明确选择部署确认；仓库和线上服务需经所有者审阅。
---

## 连接地址

- MCP endpoint：`https://mcp.duoinfo.boomdee.dpdns.org/mcp`
- 文档站：`https://docs.duoinfo.boomdee.dpdns.org/`
- 健康检查：`https://mcp.duoinfo.boomdee.dpdns.org/health`

以上是项目配置的目标地址；实际 DNS、自定义域名证书和线上部署完成后才会可用。

## 从这里开始

- [MCP API 与工具](API)：输入约束、JSON 结构和错误语义。
- [数据字段与过滤规则](DATA-FIELDS)：哪些公开字段会返回，哪些字段永远丢弃。
- [隐私与安全](SECURITY)：批量限制、上游接口风险和公开部署注意事项。
- [开发、测试与排错](DEVELOPMENT)：本地启动与验证方式。
- [GitHub Actions 部署](DEPLOYMENT)：Wrangler 设备登录、公开日志风险、域名要求和手动部署步骤。

> 本项目使用 Duolingo 网站的未文档化接口，不是 Duolingo 官方产品。接口可能变化或限流；请只查询有正当理由且明确提供的用户名。
