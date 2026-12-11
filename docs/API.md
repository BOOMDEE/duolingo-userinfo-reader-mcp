# MCP API 与工具

## 连接方式

服务使用 Cloudflare Agents SDK 的无状态 MCP Streamable HTTP handler。远程端点为 `/mcp`，必须经过 OAuth 2.1 Bearer 认证；健康检查是无需登录的普通 HTTP GET `/health`。OAuth discovery、metadata、授权、token 和客户端注册路径见[认证说明](AUTHENTICATION.md)。JSON-RPC/MCP 结果同时包含 MCP `structuredContent` 和可读 JSON 文本，适合支持结构化工具结果的客户端，也能由其他客户端解析文本。

## REST API

REST 查询使用 API Key，而不是 OAuth access token；API Key 只适用于以下 REST 查询，不会绕过 `/mcp` 的 GitHub OAuth。用户通过带 `mcp:read` scope 的服务 OAuth access token 管理 API Key；`mcp:read` 是本服务 scope，不是 GitHub scope，GitHub OAuth App 不申请额外 GitHub scopes。每个账户最多有 10 个有效 API Key，创建时完整 Key 仅返回一次。

| 方法 | 路径 | 认证 | 用途 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/users/{username}` | `Authorization: Bearer $API_KEY` | 查询一个用户名 |
| `POST` | `/api/v1/users/batch` | `Authorization: Bearer $API_KEY` | 查询一批用户名 |
| `GET` | `/api/v1/openapi.json` | 无 | OpenAPI 3.1 描述 |
| `GET` / `POST` | `/mcp/v1/api-keys` | 服务 OAuth access token | 列出或创建 Key |
| `DELETE` | `/mcp/v1/api-keys/{id}` | 服务 OAuth access token | 撤销 Key |

在[REST Playground](PLAYGROUND.md)中连接 GitHub、创建 API Key 并交互测试。命令行示例（先把新 Key 放进 shell 环境变量，不要提交真实 Key）：

```bash
export API_KEY='粘贴刚创建的 Key'
curl -sS -H "Authorization: Bearer $API_KEY" \
  "https://mcp.duoinfo.boomdee.dpdns.org/api/v1/users/Duolingo"

curl -sS -X POST -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"usernames":["Duolingo","learner_two"]}' \
  "https://mcp.duoinfo.boomdee.dpdns.org/api/v1/users/batch"
```

单查返回一个与 MCP 单查相同结构的结果；批查返回 `requested`、`counts` 和按输入顺序排列的 `results`。两种 REST 查询都返回白名单 `profile` 与完整解析的 `rawData`。批量无固定人数上限，仍受 64 KiB 请求体、并发、超时和响应预算约束。REST 与 `/mcp` 查询共享每账户配额。详细配额和 Key 使用方式见[认证说明](AUTHENTICATION.md)与[Playground](PLAYGROUND.md)。

## 输入约束

- `username` 必须是 1–50 个 Unicode 字母、数字、点、下划线或连字符。
- 空格会先去除；邮箱、`@`、URL、斜线和查询表达式会被拒绝。
- 批量 `usernames` 至少 1 项；没有固定数量上限，不接受大小写不同但实际重复的用户名。`compare_users` 至少 2 项。
- MCP POST 请求体最多 64 KiB；OAuth 同意表单最多 8 KiB。超大的 MCP 请求体返回 HTTP 413。
- 每个用户名最多 50 个字符。批次最多 3 个同时进行的上游请求；每次上游请求最多 10 秒，每个批次最多 120 秒。
- 单个上游 JSON 响应最多 1 MiB；每批上游 JSON 总响应预算为 8 MiB。服务会预留在途请求预算，预算耗尽后不再启动新查询。
- 每个通过服务 OAuth 或账户 API Key 认证的 GitHub 账户，查询请求默认每 UTC 小时最多 200 次、每 UTC 日最多 400 次；MCP 与 REST 查询共享计数。部署者可在 Cloudflare Worker Dashboard 设置 `RATE_LIMIT_PER_HOUR` / `RATE_LIMIT_PER_UTC_DAY`。计数跨实例共享，超限返回 HTTP 429 和 `Retry-After`；计数存储不可用时 fail closed 返回 503。完整说明见[认证指南](AUTHENTICATION.md)。
- 不提供“搜索用户名”或“按邮箱查用户”的工具。

## 工具

### `get_user_info`

输入：

```json
{"username":"Duolingo"}
```

输出形状：

```json
{
  "username": "Duolingo",
  "status": "ok",
  "profile": {
    "id": 123456,
    "username": "Duolingo",
    "name": "显示名称",
    "streak": 12,
    "totalXp": 3456,
    "courses": []
  },
  "rawData": {
    "users": [
      {
        "id": 123456,
        "username": "Duolingo",
        "name": "显示名称",
        "streak": 12,
        "totalXp": 3456,
        "email": "可能存在的字段",
        "其他上游字段": "原样保留"
      }
    ]
  }
}
```

上面仅为结构示意；实际字段取决于接口响应且不会合成缺失值。`profile` 仍只含 `DATA-FIELDS.md` 白名单字段；`rawData` 是整份可解析上游 JSON 响应，不做字段过滤或脱敏，可能包含邮箱、电话及内部/非公开字段。详情见 [`DATA-FIELDS.md`](DATA-FIELDS.md) 与 [`SECURITY.md`](SECURITY.md)。

### `get_users_info`

输入：

```json
{"usernames":["learner_one","learner_two"]}
```

输出中 `results` 与输入顺序一致；每项有 `status`：`ok`、`not_found` 或 `error`，并有该用户名查询对应的 `rawData`（无可用 JSON 响应时为 `null`）。汇总 `counts` 分别统计 `found`、`notFound` 和 `errors`。一个用户失败不会丢弃同批其他结果；若整批超时或耗尽 8 MiB 总响应预算，未开始的项目会返回对应错误。批量结果中的原始数据也可能包含敏感或内部字段。

### `compare_users`

输入：

```json
{"usernames":["learner_one","learner_two"]}
```

返回查询计数、每个找到用户的 XP/打卡/当前课程/课程数、`totalXp` 与 `streak` 排名，以及未找到或出错项目。没有数值的指标不进入对应排名；并列值采用稳定排序位置，不声称竞赛排名。

### `get_user_learning_stats`

输入：`{"username":"learner_one"}`。返回 `totalXp`、连续打卡、当前课程 ID、课程数、课程 XP 和皇冠总数、课程中出现的语言代码，以及 `totalXp - courseXp`（若总 XP 缺失则为 `null`）。这是简单统计，不表示 Duolingo 的官方进度公式。

### `get_user_courses`

输入：`{"username":"learner_one"}`。返回经过字段白名单过滤的课程详情和 `courseCount`、`courseXp`、`crowns` 合计。

### `get_user_achievements`

输入：`{"username":"learner_one"}`。返回经过字段白名单过滤的成就数组和 `achievementCount`。接口可能返回空数组，或不再提供旧版成就。

## 状态与错误

- `ok`：精确匹配到用户名，并返回过滤后的资料。
- `not_found`：上游没有返回该用户名。
- `error`：请求超时、网络失败、上游限流/错误、非 JSON 或响应结构异常。

`rawData` 保存 2xx JSON 响应的完整解析结果，包括顶层响应结构与未匹配字段；它是 JSON 数据结构而非字节级原文，不含 HTTP headers，单次响应上限为 1 MiB、每批总上限为 8 MiB。404、其他非 2xx、非 JSON、无效 JSON、超时或网络错误时 `rawData` 为 `null`。错误对象包含 `code` 和简洁 `message`，不会把非 2xx 错误响应体传回客户端。批量结果按项目报告错误；单用户 MCP 工具在请求发生错误时会设置 MCP `isError`。MCP 与 REST 批量 POST 请求体超 64 KiB 时返回 HTTP 413。

## English summary

The `/mcp` endpoint requires a service-issued OAuth 2.1 Bearer token with `mcp:read`; this is a service scope, not a GitHub OAuth scope, and the GitHub OAuth App requests no extra GitHub scopes. REST lookup endpoints use account-created API keys; those keys do not work with `/mcp`. `/health` is public and health-only. Each authenticated GitHub account defaults to 200 MCP/REST lookup requests per UTC hour and 400 per UTC day, configurable through Cloudflare Worker variables. Batches have no fixed username-count ceiling. Limits are 64 KiB per POST body, three concurrent upstream requests, 10 seconds per username, 120 seconds per batch, 1 MiB per upstream JSON response, and 8 MiB of aggregate upstream JSON per batch. Oversized request bodies return HTTP 413. See the bilingual [OAuth authentication and setup guide](AUTHENTICATION.md) and [REST Playground](PLAYGROUND.md).
